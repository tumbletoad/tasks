// The prompt bar takes files, end to end against the real service process: a pasted picture as a
// chip at the caret and a preview above the text, a dropped or picked file as a preview alone, a
// note and a run that carry them, a reload that keeps them, and what a person meets when an upload
// does not go: too large, the service gone, a read-only space, an upload the store let go. Then the
// box as an editor in each browser: lines, the keys, undo, pasted text, the length, an input method.
// Every file is drawn or written here.
import { expect, type Locator, type Page, type Route } from "@playwright/test";
import { createHash } from "node:crypto";
import { readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "./fixture.ts";
import {
  answerOf,
  axeFound,
  openRow,
  taskWindow,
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

/** What a copy or a cut in `target` puts on the clipboard, read as another program reads it. */
async function clip(target: Locator, kind: "copy" | "cut"): Promise<Carried> {
  return target.evaluate((element, kind) => {
    const data = new DataTransfer();
    const event = new ClipboardEvent(kind, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    element.dispatchEvent(event);
    return { text: data.getData("text/plain"), html: data.getData("text/html") };
  }, kind);
}

/**
 * Two frames: the box has read a caret the keys moved. A headless browser tells it only after a
 * frame, where a person's next key comes much later.
 */
const caretRead = (page: Page): Promise<unknown> =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );

/** Holds each request to `url` until the test lets it go: in the order they came. */
async function holding(page: Page, url: string): Promise<Route[]> {
  const held: Route[] = [];
  await page.route(url, (route) => {
    held.push(route);
  });
  return held;
}

const NOTE = "**/api/v1/op/entry.add";
const UPLOAD = "**/api/v1/files/upload";

/** What a note was sent with. */
interface NoteBody {
  readonly text: string;
  readonly request_id: string;
  readonly uploads?: readonly { readonly sha256: string; readonly name: string }[];
}

const shaOf = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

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
/** The notes on their way above the bar, each with its files and its line. */
const unsent = (window: Locator, text: string) =>
  window.locator('[data-part="unsent-note"]').filter({ hasText: text });
const toast = (page: Page) => page.locator('[data-part="toast-text"]');
const noteWith = (window: Locator, text: string) =>
  window.locator('[data-entry="note"]').filter({ hasText: text });

/** The text of the task's notes as the service lists them, newest first. */
async function notes(world: World, ref: string): Promise<string[]> {
  const read = (await world.op(world.mira.id, "task.get", {
    task: ref,
    sections: ["notes"],
  })) as { sections: { notes: { text: string }[] } };
  return read.sections.notes.map((note) => note.text);
}

/** Every file of a kept upload is taken out of the space: as the week's upkeep does. */
function letGo(world: World, bytes: Buffer): void {
  const sha = shaOf(bytes);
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

  test("an upload that did not go says which file and why: the service gone, a read-only space; a note leaves the box at its press and waits above it for its files", async ({
    page,
    world,
  }) => {
    const ref = await addTask(world, "Send the scans");
    const window = await openTask(page, world, ref);
    const composer = promptField(window);
    await composer.click();
    await page.keyboard.type("The scans");

    // The service gone mid-upload: the file says so, with Try again.
    await page.route(UPLOAD, (route) => route.abort("connectionreset"));
    await pick(page, window, [textFile("scan-1.txt", "page one")]);
    await expect(waitsOf(window)).toHaveText(/^scan-1\.txt was not uploaded\.Try again$/u);
    // A note with it leaves the box, and waits above it with the file and its Try again.
    await composer.press("Enter");
    await expectWords(composer, "");
    const first = unsent(window, "The scans");
    await expect(first.locator('[data-part="kept-note"]')).toContainText(
      "Note waits for its files",
    );
    await expect(first.locator('[data-part="bar-file-waits"]')).toHaveText(
      /^scan-1\.txt was not uploaded\.Try again$/u,
    );
    await page.unroute(UPLOAD);
    await first.getByRole("button", { name: "Try again" }).click();
    await expect(first).toHaveCount(0, { timeout: SLOW_MS });
    expect(await notes(world, ref)).toEqual(["The scans"]);

    // A read-only space keeps the file out, and says why.
    await page.route(UPLOAD, (route) =>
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
    await page.unroute(UPLOAD);

    // A press while a file uploads: the note waits above the box, and the box is the person's.
    const uploads = await holding(page, UPLOAD);
    await composer.click();
    await page.keyboard.type("The last scan");
    await pick(page, window, [textFile("scan-3.txt", "page three")]);
    await expect.poll(() => uploads.length).toBe(1);
    await composer.press("Enter");
    await page.keyboard.type("Next");
    await expectWords(composer, "Next");
    const last = unsent(window, "The last scan");
    await expect(last.locator('[data-part="kept-note"]')).toContainText("Note on its way");
    await expect(last.locator('[data-part="bar-file"]')).toHaveAttribute("data-state", "uploading");
    await uploads[0]?.continue();
    await expect(last).toHaveCount(0, { timeout: SLOW_MS });
    expect(await notes(world, ref)).toEqual(["The last scan", "The scans"]);
    await expectWords(composer, "Next");
    await page.unroute(UPLOAD);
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
    await expectWords(composer, "");
    const kept = unsent(window, "The receipt");
    await expect(kept.locator('[data-part="bar-file-waits"]')).toHaveText(
      /^receipt\.txt is no longer here: attach it again\.Attach again$/u,
      { timeout: SLOW_MS },
    );
    await expect(kept).toContainText("Note waits for its files");
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      kept.getByRole("button", { name: "Attach again" }).click(),
    ]);
    await chooser.setFiles([receipt]);
    await expect(kept).toHaveCount(0, { timeout: SLOW_MS });
    expect(await notes(world, ref)).toEqual(["The receipt"]);
  });

  test("a note takes the files that stood at its press, each by its own identity: one taken out while it uploads reaches no other, even when it ends last; words typed and a file added while the note waits stay in the box", async ({
    page,
    world,
  }) => {
    const ref = await addTask(world, "Send the right plan");
    const window = await openTask(page, world, ref);
    const composer = promptField(window);
    const run = test.info().project.name;
    const old = textFile("plan.txt", `the old plan (${run})`);
    const fresh = textFile("plan.txt", `the new plan (${run})`);
    await composer.click();
    await page.keyboard.type("The plan");

    // The old plan taken out while it uploads, and the new one picked.
    const uploads = await holding(page, UPLOAD);
    await pick(page, window, [old]);
    await expect.poll(() => uploads.length).toBe(1);
    await tile(window, "plan.txt").getByRole("button", { name: "Remove plan.txt" }).click();
    await pick(page, window, [fresh]);
    await expect.poll(() => uploads.length).toBe(2);

    // Enter, and the next words at once, while the note waits for its file and then its answer.
    const answers = await holding(page, NOTE);
    await composer.press("Enter");
    await page.keyboard.type("next");
    await expectWords(composer, "next");
    await uploads[1]?.continue();
    await expect.poll(() => answers.length, { timeout: SLOW_MS }).toBe(1);
    const sent = answers[0]?.request().postDataJSON() as NoteBody;
    expect(sent.text).toBe("The plan");
    expect(sent.uploads?.map((file) => file.sha256)).toEqual([shaOf(fresh.buffer)]);
    // The removed plan's upload ends last, and reaches no file.
    await uploads[0]?.continue();
    await page.unroute(UPLOAD);
    await pick(page, window, [textFile("next-steps.txt", `then the roof (${run})`)]);
    await expect(tilesOf(window)).toHaveCount(1);
    await answers[0]?.continue();
    await expect(unsent(window, "The plan")).toHaveCount(0, { timeout: SLOW_MS });
    await expectWords(composer, "next");
    await uploaded(window, 1);
    await expect(tile(window, "next-steps.txt")).toBeVisible();
    expect(await notes(world, ref)).toEqual(["The plan"]);
  });

  test("a note waiting for its file goes once it is uploaded, after its window was closed and opened again, and while it shows a step", async ({
    page,
    world,
  }) => {
    const run = test.info().project.name;
    const ref = await addTask(world, "Send the floor plan");
    const step = `Measure the hall (${run})`;
    const added = (await world.op(world.mira.id, "task.add", {
      tasks: [{ title: step, under: ref }],
    })) as Added;
    const stepRef = added.tasks[0]?.ref ?? "";
    let window = await openTask(page, world, ref);
    const uploads = await holding(page, UPLOAD);

    // Closed and opened again while its file uploads.
    await promptField(window).click();
    await page.keyboard.type("The plan");
    await pick(page, window, [textFile("plan.txt", `the hall plan (${run})`)]);
    await expect.poll(() => uploads.length).toBe(1);
    await promptField(window).press("Enter");
    await window.locator('[data-part="window-close"]').click();
    await expect(window).toHaveCount(0);
    window = await openRow(page, ref);
    await uploads[0]?.continue();
    await expect.poll(() => notes(world, ref), { timeout: SLOW_MS }).toEqual(["The plan"]);
    await expect(noteWith(window, "The plan")).toBeVisible({ timeout: SLOW_MS });

    // The window shows a step while the next note's file uploads.
    await promptField(window).click();
    await page.keyboard.type("The photo");
    const photo = textFile("photo.txt", `the hall photo (${run})`);
    await pick(page, window, [photo]);
    await expect.poll(() => uploads.length).toBe(2);
    await promptField(window).press("Enter");
    await window.locator('[data-part="steps"] [data-part="step-open"]').first().click();
    await expect(taskWindow(page, stepRef)).toBeVisible({ timeout: SLOW_MS });
    const [posted] = await Promise.all([page.waitForRequest(NOTE), uploads[1]?.continue()]);
    const body = posted.postDataJSON() as NoteBody & { task: string };
    expect(body.uploads?.map((file) => file.sha256)).toEqual([shaOf(photo.buffer)]);
    await expect
      .poll(() => notes(world, ref), { timeout: SLOW_MS })
      .toEqual(["The photo", "The plan"]);
  });

  test("another tab's chip stays when a note's answer comes", async ({ page, world }) => {
    const ref = await addTask(world, "Mark both photos");
    const window = await openTask(page, world, ref);
    const composer = promptField(window);
    await composer.click();
    await page.keyboard.type("The first ");
    await carry(composer, "paste", { files: [await drawn(page, "first.png", 30)] });
    await uploaded(window, 1);
    const answers = await holding(page, NOTE);
    await composer.press("Enter");
    await expect.poll(() => answers.length, { timeout: SLOW_MS }).toBe(1);

    // Another tab writes its own chip while the note waits for its answer.
    const other = await page.context().newPage();
    const there = await openTask(other, world, ref);
    await promptField(there).click();
    await other.keyboard.type("The second ");
    await carry(promptField(there), "paste", { files: [await drawn(other, "second.png", 90)] });
    await uploaded(there, 1);
    await answers[0]?.continue();
    await expect(unsent(window, "The first")).toHaveCount(0, { timeout: SLOW_MS });
    await other.reload();
    await expect(there).toBeVisible({ timeout: SLOW_MS });
    await expectWords(promptField(there), "The second [](attachment:1) ", { timeout: SLOW_MS });
    await expect(tile(there, "second.png")).toBeVisible();
    await other.close();
  });

  test("a note whose answer was lost waits above the box; the same words with another file are a new note, and with the same file that note, also when pressed while the file uploads", async ({
    page,
    world,
  }) => {
    const ref = await addTask(world, "Share the photo");
    const window = await openTask(page, world, ref);
    const composer = promptField(window);
    const run = test.info().project.name;
    const first = textFile("photo.txt", `the first photo (${run})`);
    const second = textFile("photo.txt", `the second photo (${run})`);
    await composer.click();
    await page.keyboard.type("The photo");
    await pick(page, window, [first]);
    await uploaded(window, 1);

    // The service saves the note, and its answer is lost on the way back, twice.
    const bodies: NoteBody[] = [];
    await page.route(
      NOTE,
      async (route) => {
        bodies.push(route.request().postDataJSON() as NoteBody);
        await answerOf(route);
        await route.abort("connectionreset");
      },
      { times: 2 },
    );
    await composer.press("Enter");
    await expect(toast(page)).toHaveText("The note was not saved. Its words are kept here.");
    const kept = unsent(window, "The photo");
    await expect(kept.locator('[data-part="kept-note"]')).toContainText(
      "Note not confirmed as saved",
    );
    await expectWords(composer, "");

    // The same words with another file: another request, not the first one again.
    await composer.click();
    await page.keyboard.type("The photo");
    await pick(page, window, [second]);
    await uploaded(window, 1);
    const [again] = await Promise.all([page.waitForRequest(NOTE), composer.press("Enter")]);
    const body = again.postDataJSON() as NoteBody;
    expect(body.request_id).not.toBe(bodies[0]?.request_id);
    expect(body.uploads?.map((file) => file.sha256)).toEqual([shaOf(second.buffer)]);
    await expect
      .poll(() => notes(world, ref), { timeout: SLOW_MS })
      .toEqual(["The photo", "The photo"]);

    // The same words with the same file, pressed while it uploads: the first note, under its ID.
    const uploads = await holding(page, UPLOAD);
    await composer.click();
    await page.keyboard.type("The photo");
    await pick(page, window, [first]);
    await expect.poll(() => uploads.length).toBe(1);
    await composer.press("Enter");
    await expectWords(composer, "");
    const [retry] = await Promise.all([page.waitForRequest(NOTE), uploads[0]?.continue()]);
    await page.unroute(UPLOAD);
    expect((retry.postDataJSON() as NoteBody).request_id).toBe(bodies[0]?.request_id);
    await expect(window.locator('[data-part="unsent-note"]')).toHaveCount(0, { timeout: SLOW_MS });
    expect(await notes(world, ref)).toEqual(["The photo", "The photo"]);
  });

  test("a note at the box's limit goes with its file, though the file's name makes it longer", async ({
    page,
    world,
  }) => {
    const ref = await addTask(world, "Send the long list");
    const window = await openTask(page, world, ref);
    const composer = promptField(window);
    const name = `${"the-inventory-of-the-whole-cellar-".repeat(2)}list.txt`;
    const list = textFile(name, `every shelf (${test.info().project.name})`);
    const words = "x".repeat(19_980);
    await composer.fill(words);
    await carry(composer, "paste", { files: [list] });
    await uploaded(window, 1);
    const [posted] = await Promise.all([page.waitForRequest(NOTE), composer.press("Enter")]);
    await expectWords(composer, "");
    const { text } = posted.postDataJSON() as NoteBody;
    expect(text.length).toBeGreaterThan(20_000);
    expect(text).toBe(`${words}[${name}](attachment:1)`);
    await expect(window.locator('[data-part="unsent-note"]')).toHaveCount(0, { timeout: SLOW_MS });
    expect(await notes(world, ref)).toHaveLength(1);
  });

  test("a chip copies and cuts as itself in the box, and as its file's name for any other program; a file refused at a paste changes nothing", async ({
    page,
    world,
  }) => {
    const ref = await addTask(world, "Move the sketch");
    const window = await openTask(page, world, ref);
    const composer = promptField(window);
    await composer.click();
    await page.keyboard.type("See ");
    await carry(composer, "paste", { files: [await drawn(page, "frame-sketch.png", 120)] });
    await page.keyboard.type("for the frame");
    await uploaded(window, 1);

    await page.keyboard.press("ControlOrMeta+a");
    const copied = await clip(composer, "copy");
    expect(copied.text).toBe("See frame-sketch.png for the frame");
    await expectWords(composer, "See [](attachment:1) for the frame");
    const cut = await clip(composer, "cut");
    await expectWords(composer, "");
    await expect(tilesOf(window)).toHaveCount(0);
    await carry(composer, "paste", cut);
    await expectWords(composer, "See [](attachment:1) for the frame");
    await expect(tilesOf(window)).toHaveCount(1);

    // A chip from another box whose file this one does not hold comes as its file's name.
    const elsewhere = (cut.html ?? "").replace(/data-ttasks-file="[^"]*"/u, 'data-ttasks-file="x"');
    await page.keyboard.press("ControlOrMeta+a");
    await carry(composer, "paste", { text: cut.text ?? "", html: elsewhere });
    await expectWords(composer, "See frame-sketch.png for the frame");

    // A file larger than a file may be, pasted over the words: they stay.
    await page.keyboard.press("ControlOrMeta+a");
    await carry(composer, "paste", {
      files: [
        {
          name: "recording.mov",
          mimeType: "video/quicktime",
          buffer: Buffer.alloc(26 * 1024 ** 2),
        },
      ],
    });
    await expect(toast(page)).toHaveText(
      "recording.mov is larger than 25 MB, the most a file may be.",
    );
    await expectWords(composer, "See frame-sketch.png for the frame");
  });

  test("the same file picked twice stands twice, each with its own cross; files in a second tab show there and go with its note", async ({
    page,
    world,
  }) => {
    const ref = await addTask(world, "Note from two tabs");
    const window = await openTask(page, world, ref);
    const composer = promptField(window);
    const list = textFile("list.txt", `bread, tea (${test.info().project.name})`);
    await composer.click();
    await page.keyboard.type("The list");
    await pick(page, window, [list]);
    await pick(page, window, [list]);
    await uploaded(window, 2);
    await tilesOf(window).first().getByRole("button", { name: "Remove list.txt" }).click();
    await uploaded(window, 1);

    const other = await page.context().newPage();
    const there = await openTask(other, world, ref);
    await expectWords(promptField(there), "The list", { timeout: SLOW_MS });
    await uploaded(there, 1);
    await promptField(there).click();
    const [sent] = await Promise.all([other.waitForRequest(NOTE), other.keyboard.press("Enter")]);
    expect((sent.postDataJSON() as NoteBody).uploads?.map((file) => file.sha256)).toEqual([
      shaOf(list.buffer),
    ]);
    await expectWords(promptField(there), "", { timeout: SLOW_MS });
    await expect(tilesOf(window)).toHaveCount(0, { timeout: SLOW_MS });
    expect(await notes(world, ref)).toEqual(["The list"]);
    await other.close();
  });

  test("a reload while a file uploads keeps the words and asks for the file again", async ({
    page,
    world,
  }) => {
    const ref = await addTask(world, "Scan the form");
    const window = await openTask(page, world, ref);
    const composer = promptField(window);
    const form = textFile("form.txt", `signed (${test.info().project.name})`);
    await composer.click();
    await page.keyboard.type("The form");
    const uploads = await holding(page, UPLOAD);
    await pick(page, window, [form]);
    await expect.poll(() => uploads.length).toBe(1);
    // The upload is still held as the page goes: it never reaches the service.
    await page.reload();
    await page.unroute(UPLOAD);
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    await expectWords(composer, "The form", { timeout: SLOW_MS });
    await expect(waitsOf(window)).toHaveText(
      /^form\.txt is no longer here: attach it again\.Attach again$/u,
    );
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      waitsOf(window).getByRole("button", { name: "Attach again" }).click(),
    ]);
    await chooser.setFiles([form]);
    await uploaded(window, 1);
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
    // The page's picker is caught once the browser has heard the wait: a key press, unlike a click,
    // reaches the page at once, so the wait starts a step before it.
    const chooser = page.waitForEvent("filechooser");
    await page.keyboard.press("Tab");
    await expect(window.locator('[data-part="attach"]')).toBeFocused();
    await page.keyboard.press("Enter");
    await (await chooser).setFiles([textFile("first.txt", "one"), textFile("second.txt", "two")]);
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

    // Ctrl+B (Cmd+B on macOS) is the page's: it toggles the side menu from the box too.
    const sideMenu = page.getByRole("navigation", { name: "Views and projects" });
    const shown = await sideMenu.isVisible();
    await page.keyboard.press("ControlOrMeta+b");
    await expect(sideMenu).toBeVisible({ visible: !shown });
    await page.keyboard.press("ControlOrMeta+b");
    await expect(sideMenu).toBeVisible({ visible: shown });
    await expectWords(composer, "First line\nsecond line");

    // Text copied with a picture is text: the file stays out when the words are more than its name.
    await carry(composer, "paste", {
      text: " and a third",
      html: '<p>and a third <img src="x.png"></p>',
      files: [textFile("x.png", "not a picture")],
    });
    await expectWords(composer, "First line\nsecond line and a third");
    await expect(tilesOf(window)).toHaveCount(0);

    await page.keyboard.press("Enter");
    await expectWords(composer, "", { timeout: SLOW_MS });
    expect(await notes(world, ref)).toEqual(["First line\nsecond line and a third"]);

    // Delete and Backspace take the letter beside the caret.
    await page.keyboard.type("abcd");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await caretRead(page);
    await page.keyboard.press("Delete");
    await expectWords(composer, "abd");
    await page.keyboard.press("Backspace");
    await expectWords(composer, "ad");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await expectWords(composer, "");

    // A paste longer than the box takes: its start comes in, and the line under it says it is full.
    await carry(composer, "paste", { text: "x".repeat(20_001) });
    await expect.poll(async () => (await composer.textContent())?.length).toBe(20_000);
    await expect(window.locator('[data-part="limit"]')).toHaveText(
      "Full: a note or request holds 20,000 characters",
    );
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

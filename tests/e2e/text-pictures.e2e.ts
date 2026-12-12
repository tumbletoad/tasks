// Pictures in a task's description, a page's body and the new task's description, end to end
// against the real service process: a picture pasted, dropped or picked uploads at once and is named
// in the words where the caret stood, the Preview shows it, the save places it, it opens large, a
// tall one still leaves More under a clamped description, and an agent reads where it stands. The
// screens at 1,440 and 390 px in Sumi and Washi. Every picture is drawn here.
import { expect, type Locator, type Page, type Route } from "@playwright/test";
import { rmSync } from "node:fs";
import { png, written } from "./files.ts";
import { test } from "./fixture.ts";
import {
  axeFound,
  eachTheme,
  picture,
  showsSpace,
  signIn,
  taskWindow,
  violations,
  watchViolations,
} from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

/** A screenshot as one is: a light window with a title bar, a seal-red button and lines of text. */
const screenshot = png(720, 420, (x, y) => {
  if (y < 36) return [214, 206, 192];
  if (x > 520 && x < 660 && y > 340 && y < 386) return [178, 74, 58];
  if (x > 48 && x < 600 && y > 70 && y < 300 && y % 34 < 8) return [92, 84, 74];
  return [244, 240, 230];
});
/** A tall picture: a phone's screen, taller than the description's ten lines. */
const tall = png(300, 640, (x, y) =>
  y < 60 ? [60, 52, 44] : x % 100 < 90 && y % 80 < 64 ? [226, 220, 204] : [200, 192, 176],
);

interface Bytes {
  readonly name: string;
  readonly mimeType: string;
  readonly buffer: Buffer;
}

const pictureOf = (name: string, buffer: Buffer): Bytes => ({
  name,
  mimeType: "image/png",
  buffer,
});

/** Fires a paste or a drop of `files` on `target`, as the browser does. */
async function carry(target: Locator, kind: "paste" | "drop", files: readonly Bytes[]) {
  const sent = files.map((file) => ({
    name: file.name,
    type: file.mimeType,
    base64: file.buffer.toString("base64"),
  }));
  await target.evaluate(
    (element, { kind, sent }) => {
      const data = new DataTransfer();
      for (const file of sent) {
        const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
        data.items.add(new File([bytes], file.name, { type: file.type }));
      }
      const init = { bubbles: true, cancelable: true };
      if (kind === "paste") {
        const paste = new ClipboardEvent("paste", init);
        Object.defineProperty(paste, "clipboardData", { value: data });
        element.dispatchEvent(paste);
        return;
      }
      element.dispatchEvent(new DragEvent("dragover", { ...init, dataTransfer: data }));
      element.dispatchEvent(new DragEvent("drop", { ...init, dataTransfer: data }));
    },
    { kind, sent },
  );
}

const UPLOADS = "**/api/v1/files/upload";
const READS = "**/api/v1/op/task.get";

/** Holds each request to `url` until the test lets it go. */
async function hold(page: Page, url: string): Promise<Route[]> {
  const held: Route[] = [];
  await page.route(url, (route) => {
    held.push(route);
  });
  return held;
}

/** Brings `scope` into view and waits until every picture in it, each preview's too, has loaded. */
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

interface Added {
  readonly tasks: readonly { readonly ref: string }[];
}

async function addTask(world: World, title: string, description?: string): Promise<string> {
  const added = (await world.op(world.mira.id, "task.add", {
    tasks: [
      {
        title: `${title} (${test.info().project.name})`,
        under: "home",
        ...(description === undefined ? {} : { description }),
      },
    ],
  })) as Added;
  return added.tasks[0]?.ref ?? "";
}

async function description(world: World, ref: string): Promise<string> {
  const read = (await world.op(
    world.mira.id,
    "task.get",
    { task: ref, sections: ["description"] },
    "agent",
  )) as { sections: { description?: string } };
  return read.sections.description ?? "";
}

const REFERENCE = /!\[([^\]]*)\]\(attachment:(at_[0-9a-z]{26})\)/u;

test.describe("[A1.5.attachments.text.e2e] A picture stands in a description and a page", () => {
  test("a pasted picture uploads at once, shows in the Preview, is placed by the save and opens large; an agent reads where it stands and copies it", async ({
    page,
    world,
  }) => {
    const ref = await addTask(world, "Fix the export dialog", "The dialog cuts the last row off.");
    await watchViolations(page);
    await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
    await showsSpace(page, world.mira.name);
    const window = taskWindow(page, ref);
    const context = window.locator('[data-part="context"]');
    await context.getByRole("button", { name: "Edit the description" }).click();
    const box = window.locator('[data-part="text-edit"]');
    await expect(box).toBeFocused();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Enter");

    // Pasted: named where the caret stood, on a line of its own, and uploading meanwhile.
    const held = await hold(page, UPLOADS);
    await carry(box, "paste", [pictureOf("export dialog.png", screenshot)]);
    await expect(box).toHaveValue(
      "The dialog cuts the last row off.\n![export dialog.png](attachment:1)",
    );
    const waits = window.locator('[data-part="bar-file"][data-state="uploading"]');
    await expect(waits).toHaveCount(1);
    // A save waits for the upload, and goes once it is there.
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(box).toBeVisible();
    // The task is read again only once the Undo below is in: that read brings back the words
    // the save replaced, and they show, though the page never read the saved ones.
    const reads = await hold(page, READS);
    for (const route of held) await route.continue();
    await page.unroute(UPLOADS);
    await expect(box).toHaveCount(0, { timeout: SLOW_MS });

    // The save is one step: its toast's Undo puts the words back, and Redo the picture.
    const undone = page.waitForResponse("**/api/v1/op/history.undo");
    await page.locator('[data-part="toast-action"]').click();
    await undone;
    for (const route of reads) await route.continue();
    await page.unroute(READS);
    await expect(context).toHaveText(/^The dialog cuts the last row off\.\s*$/u, {
      timeout: SLOW_MS,
    });
    await expect(context.locator('[data-part="placed"]')).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(context.locator('[data-part="placed"]')).toHaveCount(1, { timeout: SLOW_MS });

    // Placed: the picture where the words name it, at a calm size, and nowhere twice.
    const placed = context.locator('[data-part="placed"]');
    await expect(placed).toHaveCount(1);
    await drawn(context);
    await expect(placed.locator("img")).toHaveAttribute("alt", "export dialog.png");
    expect((await placed.boundingBox())?.height ?? 0).toBeLessThanOrEqual(260);
    await placed.click();
    const view = page.locator('[data-part="picture-view"]');
    await expect(view.getByRole("heading", { name: "export dialog.png" })).toBeVisible();
    await drawn(view);
    await page.keyboard.press("Escape");
    await expect(view).toHaveCount(0);
    await expect(placed).toBeFocused();

    // An agent reads the reference where it stands, and copies the picture to read it.
    const words = await description(world, ref);
    const [, label, id] = REFERENCE.exec(words) ?? [];
    expect(label).toBe("export dialog.png");
    const copied = (await world.op(world.mira.id, "file.get", { file: id }, "agent")) as {
      path?: string;
    };
    expect(copied.path).toMatch(/export dialog\.png$/u);

    // A reload reads it again from the space.
    await page.reload();
    await showsSpace(page, world.mira.name);
    await drawn(taskWindow(page, ref).locator('[data-part="context"]'));
    expect(await violations(page)).toEqual([]);
  });

  test("a tall picture in a description still leaves More, the Preview shows a picture not yet saved, and picking one there goes back to the words", async ({
    page,
    world,
  }) => {
    const ref = await addTask(world, "Check the phone layout");
    await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
    await showsSpace(page, world.mira.name);
    const window = taskWindow(page, ref);
    await window.getByRole("button", { name: "Add a description" }).click();
    const box = window.locator('[data-part="text-edit"]');
    await box.fill("The list on a phone:\n");
    await carry(box, "drop", [pictureOf("phone.png", tall)]);
    await expect(box).toHaveValue("The list on a phone:\n![phone.png](attachment:1)");
    await window.locator('[data-part="text-preview-toggle"]').click();
    const preview = window.locator('[data-part="text-preview"] [data-part="placed"] img');
    await expect(preview).toHaveAttribute("alt", "phone.png");
    await expect(preview).toHaveAttribute("src", /^blob:/u);
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      window.locator('[data-part="text-picture"]').click(),
    ]);
    await chooser.setFiles([pictureOf("menu.png", screenshot)]);
    await expect(box).toBeVisible();
    await expect(box).toHaveValue(/!\[menu\.png\]\(attachment:2\)/u);
    await expect(window.locator('[data-part="text-preview"]')).toHaveCount(0);
    await expect(window.locator('[data-part="bar-file"]')).toHaveCount(0, { timeout: SLOW_MS });
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(box).toHaveCount(0, { timeout: SLOW_MS });

    const context = window.locator('[data-part="context"]');
    await drawn(context);
    const more = context.getByRole("button", { name: "More" });
    await expect(more).toBeVisible();
    await more.click();
    await expect(context.getByRole("button", { name: "Less" })).toBeVisible();
  });

  test("a page's body and the new task's description take pictures too", async ({
    page,
    world,
  }) => {
    const ref = await addTask(world, "Write up the export rules");
    const made = (await world.op(
      world.mira.id,
      "page.write",
      {
        action: "create",
        on: ref,
        title: "Export rules",
        body: "Rows are cut at the fold.",
        brief: "What the export keeps",
        why: "fixture page",
      },
      "agent",
    )) as { target: string };
    await signIn(page, world, `/s/${world.mira.id}/page/${made.target}`);
    await page.locator('[data-part="page-body"]').getByRole("button").first().click();
    const box = page.locator('[data-part="text-edit"]');
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Enter");
    // Picked, from the button beside the Preview.
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.locator('[data-part="text-picture"]').click(),
    ]);
    await chooser.setFiles([pictureOf("fold.png", screenshot)]);
    await expect(box).toHaveValue("Rows are cut at the fold.\n![fold.png](attachment:1)");
    await expect(page.locator('[data-part="bar-file"]')).toHaveCount(0, { timeout: SLOW_MS });
    await page.keyboard.press("ControlOrMeta+Enter");
    const body = page.locator('[data-part="page-body"]');
    await expect(body.locator('[data-part="placed"]')).toHaveCount(1, { timeout: SLOW_MS });
    await drawn(body);
    const read = (await world.op(world.mira.id, "page.read", { target: made.target }, "agent")) as {
      body?: string;
    };
    expect(read.body).toMatch(REFERENCE);
    // Ctrl+Z takes the save back as one step, and Ctrl+Shift+Z places the picture again.
    await page.keyboard.press("ControlOrMeta+z");
    await expect(body).toHaveText(/^Rows are cut at the fold\.\s*$/u, { timeout: SLOW_MS });
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(body.locator('[data-part="placed"]')).toHaveCount(1, { timeout: SLOW_MS });

    // The new task: its description takes a pasted picture, added with the task.
    await page.locator('[data-part="top-new"]').click();
    const win = page.locator('[data-part="window-dialog"][data-ref="new"]');
    await win
      .locator('[data-part="new-title"]')
      .fill(`Trim the dialog (${test.info().project.name})`);
    const field = win.locator('[data-part="new-description"]');
    await field.fill("As it is now:\n");
    await carry(field, "paste", [pictureOf("now.png", screenshot)]);
    await expect(field).toHaveValue("As it is now:\n![now.png](attachment:1)");
    await field.press("ControlOrMeta+Enter");
    await expect(win).toHaveCount(0, { timeout: SLOW_MS });
    const added = new URL(page.url()).searchParams.get("task") ?? "";
    expect(await description(world, added)).toMatch(REFERENCE);
    await drawn(taskWindow(page, added).locator('[data-part="context"]'));
  });
});

test.describe("[A1.5.attachments.text.e2e.routine] A routine's description takes pictures, also a new one's", () => {
  test("a picture pasted into the new routine's description is held through Escape and made with the routine, placed in its description", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/routines`);
    await showsSpace(page, world.mira.name);
    const open = async () => {
      await page.getByRole("main").locator('[data-part="routine-new"]').click();
      const win = page.locator('[data-part="window-dialog"][data-ref="new-routine"]');
      await expect(win.locator('[data-part="new-routine-title"]')).toBeFocused();
      return win;
    };
    let win = await open();
    const title = `Check the export dialog (${test.info().project.name})`;
    await win.locator('[data-part="new-routine-title"]').fill(title);
    await win.locator('[data-part="new-routine-schedule"]').fill("every monday");
    const field = win.locator('[data-part="new-routine-description"]');
    await field.fill("As it should look:\n");
    await carry(field, "paste", [pictureOf("now.png", screenshot)]);
    await expect(field).toHaveValue("As it should look:\n![now.png](attachment:1)");
    await expect(win.locator('[data-part="bar-file"]')).toHaveCount(0, { timeout: SLOW_MS });

    // Closed and opened again, the picture is still held for the routine.
    await page.keyboard.press("Escape");
    await expect(win).toHaveCount(0);
    win = await open();
    await expect(win.locator('[data-part="new-routine-description"]')).toHaveValue(
      "As it should look:\n![now.png](attachment:1)",
    );
    await win.locator('[data-part="new-routine-description"]').press("ControlOrMeta+Enter");
    await expect(win).toHaveCount(0, { timeout: SLOW_MS });
    const routine = page.locator('[data-part="window-dialog"]');
    await expect(routine.locator('[data-part="placed"]')).toHaveCount(1, { timeout: SLOW_MS });
    await drawn(routine.locator('[data-part="placed"]'));
    const ref = (await routine.getAttribute("data-ref")) ?? "";
    expect(await description(world, ref)).toMatch(REFERENCE);
  });

  test("a picture pasted into a routine's description is saved with it, and stands there after a reload", async ({
    page,
    world,
  }) => {
    const made = (await world.op(world.mira.id, "routine.manage", {
      action: "make",
      title: `Check the backup log (${test.info().project.name})`,
      description: "As it should look:",
      rule: "FREQ=WEEKLY;BYDAY=MO",
      // Its first time far ahead: nothing of it is due while the test runs.
      start: "2030-01-07",
      tz: "UTC",
    })) as { routine: { ref: string } };
    const ref = made.routine.ref;
    await signIn(page, world, `/s/${world.mira.id}/routines`);
    await showsSpace(page, world.mira.name);
    await page
      .getByRole("main")
      .locator(`[data-part="routine"][data-ref="${ref}"] [data-part="routine-open"]`)
      .click({ timeout: SLOW_MS });
    const window = taskWindow(page, ref);
    const context = window.locator('[data-part="context"]');
    await context.getByRole("button", { name: "Edit the description" }).click();
    const box = window.locator('[data-part="text-edit"]');
    await expect(box).toBeFocused();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Enter");
    await carry(box, "paste", [pictureOf("backup log.png", screenshot)]);
    await expect(box).toHaveValue("As it should look:\n![backup log.png](attachment:1)");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(box).toHaveCount(0, { timeout: SLOW_MS });

    // Placed by the save, and named by its ID in the routine's description.
    await expect(context.locator('[data-part="placed"]')).toHaveCount(1, { timeout: SLOW_MS });
    await drawn(context);
    const [, label] = REFERENCE.exec(await description(world, ref)) ?? [];
    expect(label).toBe("backup log.png");

    await page.reload();
    await showsSpace(page, world.mira.name);
    const again = taskWindow(page, ref).locator('[data-part="context"]');
    await expect(again.locator('[data-part="placed"] img')).toHaveAttribute(
      "alt",
      "backup log.png",
      {
        timeout: SLOW_MS,
      },
    );
    await drawn(again);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await drawn(again);
      await picture(page, `routine-picture-${String(width)}.png`);
    }
  });
});

test.describe("[A1.5.attachments.text.e2e.screens] Pictures in texts in both themes", () => {
  test("a note's placed picture beside its strip, a description clamped above More, a page showing one, the box with a picture uploading and its Preview, at 1,440 and 390 px, axe clean", async ({
    browser,
    world,
  }) => {
    test.setTimeout(300_000);
    const space = world.mira.id;
    const ref = await addTask(world, "Fix the export dialog");
    // A note that places one picture and carries another under it.
    const { folder, path } = written({ "dialog.png": screenshot, "phone.png": tall });
    const note = (await world.op(space, "entry.add", {
      task: ref,
      kind: "note",
      text: "The dialog as it is: ![dialog.png](attachment:1) The phone shows it too.",
      files: [path["dialog.png"] ?? "", path["phone.png"] ?? ""],
    })) as { files: string[] };
    rmSync(folder, { recursive: true });
    const [dialog, phone] = note.files;
    // A description and a page that name pictures the space holds, as an agent may.
    const { as_of: base } = (await world.op(space, "task.get", { task: ref }, "agent")) as {
      as_of: string;
    };
    await world.op(
      space,
      "task.update",
      {
        task: ref,
        base,
        description: {
          mode: "replace",
          text: `The dialog cuts the last row off on a phone:\n\n![the phone](attachment:${String(phone)})\n\nIt fits on a wide screen.`,
        },
      },
      "agent",
    );
    const made = (await world.op(
      space,
      "page.write",
      {
        action: "create",
        on: ref,
        title: "Export rules",
        brief: "What the export keeps",
        why: "fixture page",
        body: `Rows are cut at the fold.\n\n![The dialog](attachment:${String(dialog)})\n\nThe last row must show.`,
      },
      "agent",
    )) as { target: string };
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          bypassCSP: true,
          viewport: { width, height: 1000 },
          reducedMotion: "reduce",
        });
        const named = (what: string) => `text-pictures-${what}-${theme}-${String(width)}.png`;
        try {
          const shot = await context.newPage();
          await signIn(shot, world, `/s/${space}/task/${ref}`);
          const window = taskWindow(shot, ref);
          await expect(window).toBeVisible({ timeout: SLOW_MS });
          const described = window.locator('[data-part="context"]');
          await drawn(described);
          await expect(described.getByRole("button", { name: "More" })).toBeVisible();
          await picture(shot, named("description"));
          const noted = window
            .locator('[data-entry="note"]')
            .filter({ hasText: "The dialog as it is" });
          await drawn(noted);
          await picture(shot, named("note"));
          expect(await axeFound(shot), `axe in ${theme} at ${String(width)} px`).toEqual([]);

          // The box: a picture uploading, then its Preview.
          await described.getByRole("button", { name: "Edit the description" }).click();
          const box = window.locator('[data-part="text-edit"]');
          await expect(box).toBeFocused();
          await shot.keyboard.press("ControlOrMeta+End");
          await shot.keyboard.press("Enter");
          const held = await hold(shot, UPLOADS);
          await carry(box, "paste", [pictureOf("export dialog.png", screenshot)]);
          await expect(window.locator('[data-part="bar-file"]')).toHaveCount(1);
          await picture(shot, named("uploading"));
          for (const route of held) await route.continue();
          await shot.unroute(UPLOADS);
          await expect(window.locator('[data-part="bar-file"]')).toHaveCount(0, {
            timeout: SLOW_MS,
          });
          await window.locator('[data-part="text-preview-toggle"]').click();
          await drawn(window.locator('[data-part="text-preview"]'));
          await picture(shot, named("preview"));
          expect(await axeFound(shot), `axe in ${theme} at ${String(width)} px, box`).toEqual([]);
          // Escape keeps the words as a draft: Discard lets them go, and the description stays.
          await shot.keyboard.press("Escape");
          await window.locator('[data-part="discard-draft"]').click();
          await expect(window.locator('[data-part="draft-kept"]')).toHaveCount(0);

          await signIn(shot, world, `/s/${space}/page/${made.target}`);
          const body = shot.locator('[data-part="page-body"]');
          await expect(body.locator('[data-part="placed"]')).toHaveCount(1, { timeout: SLOW_MS });
          await drawn(body);
          await picture(shot, named("page"));
          expect(await axeFound(shot), `axe in ${theme} at ${String(width)} px, page`).toEqual([]);
          const scroll = await shot.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect(scroll, `horizontal scroll at ${String(width)} px`).toBeLessThanOrEqual(0);
        } finally {
          await context.close();
        }
      }
    });
  });
});

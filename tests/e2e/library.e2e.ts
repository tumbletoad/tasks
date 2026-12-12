// The library in the page, against the real service: a project's Library and its pages, a page
// read, corrected with the pen, its versions shown and restored, a Restore that meets an agent's
// newer words, a task's page that leaves with its task, a page made from a title alone, the Trash and back, the space's Library with the
// person's text for agents, and the screens at 1,440 and 390 px in both themes. Agents write
// through their own requests outside the page. Fixture text only.
import { expect, type Page } from "@playwright/test";
import { built, test as base } from "./fixture.ts";
import { axeFound, caughtUp, eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, startWorld, topProjects, type World } from "./world.ts";

/** A world of its own: its agents make, change and trash pages no other file may meet. */
const test = base.extend<object, { library: World }>({
  library: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const world = await startWorld(built());
      try {
        await use(world);
      } finally {
        await world.close();
      }
    },
    { scope: "worker", timeout: 240_000 },
  ],
});

/** The fixture's first area with a project, and that project. */
async function place(world: World) {
  const areas = await topProjects(world);
  const area = areas.find((a) => a.projects.length > 0);
  const project = area?.projects[0];
  if (area === undefined || project === undefined) throw new Error("the fixture has no project");
  return { area, project };
}

let made = 0;

/** A page an agent makes; returns its reference. Each title is the test's own. */
async function makePage(
  world: World,
  on: string,
  title: string,
  body: string,
  as: "agent" | "user" = "agent",
): Promise<string> {
  made += 1;
  const written = (await world.op(
    world.mira.id,
    "page.write",
    {
      action: "create",
      on,
      title: `${title} ${String(made)}`,
      brief: "Fixture brief of a page",
      body,
      why: "fixture page",
    },
    as,
  )) as { target: string };
  return written.target;
}

/** An agent's edit: these old words become those new words. */
async function agentEdit(world: World, ref: string, old: string, words: string): Promise<void> {
  await world.op(
    world.mira.id,
    "page.write",
    { action: "edit", target: ref, old, new: words, why: "fixture edit" },
    "agent",
  );
}

const libraryOf = (world: World, project: string) =>
  `/s/${world.mira.id}/project/${project}/library`;

async function open(page: Page, world: World, path: string): Promise<void> {
  await signIn(page, world, path);
  if ((page.viewportSize()?.width ?? 1440) >= 1024) await showsSpace(page, world.mira.name);
}

const row = (page: Page, ref: string) =>
  page.locator(`[data-part="page-row"][data-ref="${ref}"]`).first();
const body = (page: Page) => page.locator('[data-part="page-body"]');
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("[A5.pages.e2e.library] the library in the page", () => {
  test("a project's Library lists an agent's page as it comes, opens it, and Back returns focus to its row", async ({
    page,
    library: world,
  }) => {
    const { project } = await place(world);
    await open(page, world, libraryOf(world, project.id));
    await expect(page.locator('[data-part="crumbs"]')).toContainText(project.name);
    const ref = await makePage(
      world,
      project.id,
      "Fixture rules",
      "# Rules\n\nFixture first rule.",
    );
    await expect(row(page, ref)).toBeVisible({ timeout: SLOW_MS });
    await row(page, ref).click();
    await expect(body(page)).toContainText("Fixture first rule.");
    await expect(page.locator('[data-part="page-changed"]')).toContainText("fixture page");
    // The way back names the project: no trail names it again.
    await expect(page.locator('[data-part="page-back"]')).toContainText(project.name);
    await expect(page.locator('[data-part="page-crumb"]')).toHaveCount(0);
    await page.locator('[data-part="page-back"]').click();
    await expect(row(page, ref)).toBeFocused();
  });

  test("the feed never moves the words being read: an agent's edit is offered, and shown on request", async ({
    page,
    library: world,
  }) => {
    const { project } = await place(world);
    const ref = await makePage(world, project.id, "Fixture zones", "Fixture convert once.");
    await open(page, world, `/s/${world.mira.id}/page/${ref}`);
    await expect(body(page)).toContainText("Fixture convert once.");
    await agentEdit(world, ref, "Fixture convert once.", "Fixture convert at noon.");
    await expect(page.locator('[data-part="page-newer"]')).toBeVisible({ timeout: SLOW_MS });
    await expect(body(page)).toContainText("Fixture convert once.");
    await page.locator('[data-part="page-newer"] button').click();
    await expect(body(page)).toContainText("Fixture convert at noon.");
  });

  test("the pen corrects the body, a version is shown and restored, its Undo shows the words it brought back at once, and the words keep across a reload", async ({
    page,
    library: world,
  }) => {
    const { project } = await place(world);
    const ref = await makePage(world, project.id, "Fixture export", "Fixture first words.");
    await open(page, world, `/s/${world.mira.id}/page/${ref}`);
    await body(page).locator('[data-part="pen"]').click();
    const box = page.locator('[data-part="text-edit"]');
    await box.fill("Fixture second words.\n\nA second paragraph.");
    await box.press("ControlOrMeta+Enter");
    await expect(body(page)).toContainText("A second paragraph.", { timeout: SLOW_MS });
    await page.reload();
    await expect(body(page)).toContainText("A second paragraph.");

    await page.locator('[data-part="versions-toggle"]').click();
    await expect(page.locator('[data-part="version"]')).toHaveCount(2, { timeout: SLOW_MS });
    await page.locator('[data-part="version-show"]').first().click();
    await expect(page.locator('[data-part="page-version"]')).toContainText("Fixture first words.");
    await page.locator('[data-part="restore-shown"]').click();
    await expect(body(page)).toContainText("Fixture first words.", { timeout: SLOW_MS });
    await expect(page.locator('[data-part="page-words"]')).toBeFocused();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(body(page)).toContainText("A second paragraph.", { timeout: SLOW_MS });
    await expect(page.locator('[data-part="page-newer"]')).toHaveCount(0);
  });

  test("a body's save that gets no answer keeps the words in the box with Not saved and Try again, which saves them once the connection is back", async ({
    page,
    library: world,
  }) => {
    const { project } = await place(world);
    const ref = await makePage(world, project.id, "Fixture margins", "Fixture old margins.");
    // The page's own clock: the save goes without an answer as soon as the test moves it on.
    await page.clock.install();
    await open(page, world, `/s/${world.mira.id}/page/${ref}`);
    await page.route("**/api/v1/op/page.write", (route) => route.abort());
    await body(page).locator('[data-part="pen"]').click();
    const box = page.locator('[data-part="text-edit"]');
    await box.fill("Fixture wider margins.");
    await box.press("ControlOrMeta+Enter");
    const line = page.locator('[data-part="text-unanswered"]');
    await expect
      .poll(async () => {
        await page.clock.runFor(1_000);
        return line.count();
      })
      .toBe(1);
    await expect(line).toHaveText(/^Not saved\s*Try again$/u);
    // The words stay in the box, which takes typing again.
    await expect(box).toHaveValue("Fixture wider margins.");
    await expect(box).toBeEditable();
    await expect(box).toBeFocused();
    const wide = page.viewportSize();
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await line.scrollIntoViewIfNeeded();
      await picture(page, `page-save-unanswered-${String(width)}.png`);
    }
    if (wide !== null) await page.setViewportSize(wide);

    await page.unroute("**/api/v1/op/page.write");
    await line.getByRole("button", { name: "Try again" }).click();
    await expect(body(page)).toContainText("Fixture wider margins.", { timeout: SLOW_MS });
    await expect(box).toHaveCount(0);
    await expect(line).toHaveCount(0);
    const read = (await world.op(world.mira.id, "page.read", { target: ref })) as {
      body?: string;
    };
    expect(read.body).toContain("Fixture wider margins.");
  });

  test("a Restore that meets an agent's newer words writes nothing and shows those words first", async ({
    page,
    library: world,
  }) => {
    const { project } = await place(world);
    const ref = await makePage(world, project.id, "Fixture steps", "Fixture step one.");
    await agentEdit(world, ref, "Fixture step one.", "Fixture step one, then two.");
    await open(page, world, `/s/${world.mira.id}/page/${ref}`);
    await page.locator('[data-part="versions-toggle"]').click();
    await page.locator('[data-part="version-show"]').first().click();
    await expect(page.locator('[data-part="page-version"]')).toContainText("Fixture step one.");
    await agentEdit(world, ref, "then two.", "then three.");
    await caughtUp(page, world, world.mira.id);
    await page.locator('[data-part="restore-shown"]').click();
    await expect(page.locator('[data-part="page-version"]')).toHaveCount(0, { timeout: SLOW_MS });
    await expect(body(page)).toContainText("Fixture step one, then three.");
  });

  test("New page asks for a title alone and opens the page with its pen; its row has no brief line", async ({
    page,
    library: world,
  }) => {
    const { project } = await place(world);
    await open(page, world, libraryOf(world, project.id));
    await page.locator('[data-part="own-pages"] [data-part="new-page"]').click();
    await page.locator('[data-part="new-page-title"]').fill("Fixture visit notes");
    await page.locator('[data-part="new-page-title"]').press("Enter");
    const box = page.locator('[data-part="text-edit"]');
    await expect(box).toBeFocused({ timeout: SLOW_MS });
    await box.fill("Fixture notes of the visit.");
    await box.press("ControlOrMeta+Enter");
    await expect(body(page)).toContainText("Fixture notes of the visit.", { timeout: SLOW_MS });
    await expect(page.locator('[data-part="page-brief"]')).toContainText("No brief yet.");
    await page.goBack();
    const fresh = page.locator('[data-part="page-row"]', { hasText: "Fixture visit notes" });
    await expect(fresh).toBeVisible();
    await expect(fresh.locator('[class*="brief"]')).toHaveCount(0);
  });

  test("a new page is a step of Undo: its toast offers Undo, and Ctrl+Z moves it to the Trash", async ({
    page,
    library: world,
  }) => {
    const { project } = await place(world);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, world, libraryOf(world, project.id));
      const title = `Fixture plan ${String(width)}`;
      await page.locator('[data-part="own-pages"] [data-part="new-page"]').click();
      await page.locator('[data-part="new-page-title"]').fill(title);
      await page.locator('[data-part="new-page-title"]').press("Enter");
      await expect(page.locator('[data-part="text-edit"]')).toBeFocused({ timeout: SLOW_MS });
      await expect(page.locator('[data-part="toast-action"]')).toHaveText("Undo");
      await picture(page, `new-page-undo-${String(width)}.png`);
      await page.goBack();
      const made = page.locator('[data-part="page-row"]', { hasText: title });
      await expect(made).toBeVisible({ timeout: SLOW_MS });
      await page.locator("body").press("ControlOrMeta+z");
      await expect(made).toHaveCount(0, { timeout: SLOW_MS });
    }
  });

  test("a task's page leaves the project's Library as the task is filed into another project", async ({
    page,
    library: world,
  }) => {
    const { project } = await place(world);
    const elsewhere = (await topProjects(world))
      .flatMap((a) => a.projects)
      .find((p) => p.id !== project.id);
    if (elsewhere === undefined) throw new Error("the fixture has one project");
    const added = (await world.op(
      world.mira.id,
      "task.add",
      { tasks: [{ title: "Fixture task with notes", under: project.id }] },
      "agent",
    )) as { tasks: { ref: string }[] };
    const task = added.tasks[0]?.ref ?? "";
    const ref = await makePage(world, task, "Fixture task notes", "Fixture words.");
    await open(page, world, libraryOf(world, project.id));
    await expect(row(page, ref)).toBeVisible({ timeout: SLOW_MS });
    const { as_of } = (await world.op(world.mira.id, "task.get", { task })) as { as_of: string };
    await world.op(
      world.mira.id,
      "task.update",
      { task, set: { under: elsewhere.id }, base: as_of },
      "agent",
    );
    await expect(row(page, ref)).toHaveCount(0, { timeout: SLOW_MS });
  });

  test("Move to Trash, the page's address says it is in the Trash with Restore, the Trash lists it with where it was, and Restore brings it back to its Library", async ({
    page,
    library: world,
  }) => {
    const { project } = await place(world);
    const ref = await makePage(world, project.id, "Fixture old notes", "Fixture words.");
    await open(page, world, `/s/${world.mira.id}/page/${ref}`);
    await page.locator('[data-part="page-trash"]').click();
    await expect(page.locator('[data-part="page-trashed"]')).toBeVisible({ timeout: SLOW_MS });
    // Its address, opened again, says it is in the Trash and brings it back.
    await page.reload();
    const inTrash = page.locator('[data-part="page-in-trash"]');
    await expect(inTrash).toContainText("is in the Trash", { timeout: SLOW_MS });
    await picture(page, "page-in-trash.png");
    await inTrash.getByRole("button", { name: "Restore" }).click();
    await expect(body(page)).toContainText("Fixture words.", { timeout: SLOW_MS });
    await page.locator('[data-part="page-trash"]').click();
    await expect(page.locator('[data-part="page-trashed"]')).toBeVisible({ timeout: SLOW_MS });
    await page.goto(`${world.origin}/s/${world.mira.id}/trash`);
    const trashed = page.locator('[data-part="trashed-page"]', { hasText: ref });
    await expect(trashed).toContainText(project.name);
    await trashed.locator('[data-part="restore-page"]').click();
    await expect(trashed).toHaveCount(0, { timeout: SLOW_MS });
    await page.goto(`${world.origin}${libraryOf(world, project.id)}`);
    await expect(row(page, ref)).toBeVisible();
  });

  test("the space's Library says whose it is; the person's text for agents, written from Details with the pen, stays in its place and keeps across a reload", async ({
    page,
    library: world,
  }) => {
    await open(page, world, `/s/${world.mira.id}/library`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      `${world.mira.name} · Library`,
    );
    await expect(page.locator('[data-part="for-agents"]')).toHaveCount(0);
    await page.locator('[data-part="details"]').click();
    await page.getByRole("button", { name: "Edit the text for agents" }).click();
    const box = page.locator('[data-part="text-edit"]');
    await box.fill("Fixture: cite the task for every fact.");
    await box.press("Enter");
    await expect(page.locator('[data-part="for-agents"]')).toContainText("cite the task", {
      timeout: SLOW_MS,
    });
    await page.reload();
    await expect(page.locator('[data-part="for-agents"]')).toContainText("cite the task");
  });

  test("the Library and a page at 1,440 and 390 px in both themes: no violation, nothing sideways", async ({
    browser,
    library: world,
  }) => {
    test.setTimeout(300_000);
    const { project } = await place(world);
    const ref = await makePage(
      world,
      project.id,
      "Fixture zones for pictures",
      "# Zones\n\nStore UTC and the zone. See https://example.org/a/long/address/without/any/space/to/break/it/at/all",
    );
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          bypassCSP: true,
          viewport: { width: 1440, height: 1000 },
          reducedMotion: "reduce",
        });
        try {
          const page = await context.newPage();
          await open(page, world, libraryOf(world, project.id));
          if (width !== 1440) await page.setViewportSize({ width, height: 844 });
          await expect(row(page, ref)).toBeVisible({ timeout: SLOW_MS });
          await picture(page, `library-${theme}-${String(width)}.png`, { fullPage: true });
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ["main"])).toEqual([]);
          await row(page, ref).click();
          await expect(body(page)).toContainText("Store UTC");
          await picture(page, `page-${theme}-${String(width)}.png`, { fullPage: true });
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ["main"])).toEqual([]);
        } finally {
          await context.close();
        }
      }
    });
  });
});

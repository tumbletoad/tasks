// Notes on a project and the space, and comments under a page, in the page against the real
// service on a tree space: the person writes one in the field and reads it newest first, an
// agent's arrives without a reload, the pen corrects one, the bin takes one back and its Undo puts
// it back, a draft at the limit keeps across leaving and a reload, a note sent as the person
// leaves is written once, a page takes a comment under its words (a task's page too), the
// space's Library holds the space's notes, and the screens at 1,440 and 390 px in both themes.
// Agents write through their own requests outside the page. Fixture text only.
import { expect, type Page } from "@playwright/test";
import { built, test as base } from "./fixture.ts";
import { axeFound, eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, startWorld, topProjects, type World } from "./world.ts";

/** A world of its own: its agents write notes no other file may meet. */
const test = base.extend<object, { notes: World }>({
  notes: [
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

/** A project of the fixture's, one per test, so no test meets another's notes. */
async function projectOf(world: World, n: number): Promise<{ id: string; name: string }> {
  const all = (await topProjects(world)).flatMap((top) => [top, ...top.projects]);
  const project = all[n % all.length];
  if (project === undefined) throw new Error("the fixture has no project");
  return { id: project.id, name: project.name };
}

async function open(page: Page, world: World, path: string): Promise<void> {
  await signIn(page, world, path);
  if ((page.viewportSize()?.width ?? 1440) >= 1024) await showsSpace(page, world.mira.name);
}

const notesOf = (world: World, project: string) => `/s/${world.mira.id}/project/${project}/notes`;
const field = (page: Page) => page.locator('[data-part="note-field"] textarea').first();
const item = (page: Page, text: string) =>
  page.locator('[data-part="note-list"] > li').filter({ hasText: text });
const agentNote = (world: World, on: string, text: string) =>
  world.op(world.mira.id, "entry.add", { on, kind: "decision", text }, "agent");

test.describe("[A5.notes.e2e.nodes] notes on a project, the space and a page", () => {
  test("a person writes a project's note, an agent's arrives newest first, the pen corrects one and the bin's Undo puts it back", async ({
    page,
    notes: world,
  }) => {
    const project = await projectOf(world, 0);
    await open(page, world, `/s/${world.mira.id}/project/${project.id}`);
    await page.locator('[data-part="notes-tab"]').click();
    await expect(page).toHaveURL(new RegExp(`/project/${project.id}/notes$`, "u"));
    await field(page).fill("Fixture delivery in week 3.");
    await field(page).press("Enter");
    await expect(item(page, "Fixture delivery in week 3.")).toBeVisible({ timeout: SLOW_MS });
    await expect(field(page)).toHaveValue("");

    await agentNote(world, project.id, "Fixture boards of larch.");
    const first = page.locator('[data-part="note-list"] > li').first();
    await expect(first).toContainText("Fixture boards of larch.", { timeout: SLOW_MS });
    await expect(first).toContainText("decision");

    const mine = item(page, "Fixture delivery in week 3.");
    await mine.locator('[data-part="pen"]').click();
    const box = page.locator('[data-part="text-edit"]');
    await box.fill("Fixture delivery in week 4.");
    await box.press("ControlOrMeta+Enter");
    await expect(item(page, "Fixture delivery in week 4.")).toBeVisible({ timeout: SLOW_MS });
    await expect(item(page, "Fixture delivery in week 4.")).toContainText("edited by you");

    await item(page, "Fixture delivery in week 4.").locator('[data-part="remove-note"]').click();
    await expect(item(page, "Fixture delivery in week 4.")).toHaveCount(0, { timeout: SLOW_MS });
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(item(page, "Fixture delivery in week 4.")).toBeVisible({ timeout: SLOW_MS });
  });

  test("a draft as long as a note gets says so, and keeps across leaving and a reload", async ({
    page,
    notes: world,
  }) => {
    const project = await projectOf(world, 1);
    await open(page, world, notesOf(world, project.id));
    const full = "Fixture a long thought. ".repeat(1_000).slice(0, 20_000);
    await field(page).fill(full);
    await expect(page.locator('[data-part="note-field"] [data-part="limit"]')).toContainText(
      "Full",
    );
    await page.locator('[data-part="node-tabs"] a').first().click();
    await page.locator('[data-part="notes-tab"]').click();
    await expect(field(page)).toHaveValue(full);
    await page.reload();
    await expect(field(page)).toHaveValue(full);
    await field(page).fill("");
  });

  test("a note sent as the person leaves is written once, and the field is empty on return", async ({
    page,
    notes: world,
  }) => {
    const project = await projectOf(world, 4);
    await open(page, world, notesOf(world, project.id));
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/v1/op/entry.add", async (route) => {
      await released;
      await route.continue().catch(() => undefined);
    });
    await field(page).fill("Fixture sent while leaving.");
    const answered = page.waitForResponse("**/api/v1/op/entry.add");
    await field(page).press("Enter");
    await page.locator('[data-part="node-tabs"] a').first().click();
    release();
    await answered;
    await page.unroute("**/api/v1/op/entry.add");
    await page.locator('[data-part="notes-tab"]').click();
    await expect(item(page, "Fixture sent while leaving.")).toHaveCount(1, { timeout: SLOW_MS });
    await expect(field(page)).toHaveValue("");
  });

  test("a page takes a comment under its words, and an agent's comes in", async ({
    page,
    notes: world,
  }) => {
    const project = await projectOf(world, 2);
    const made = (await world.op(
      world.mira.id,
      "page.write",
      {
        action: "create",
        on: project.id,
        title: "Fixture soil",
        brief: "Fixture brief of a page",
        body: "Fixture loam with compost.",
        why: "fixture page",
      },
      "agent",
    )) as { target: string };
    await open(page, world, `/s/${world.mira.id}/page/${made.target}`);
    const comments = page.locator('[data-part="comments"]');
    await comments.locator("textarea").fill("Fixture the compost share is out of date.");
    await comments.getByRole("button", { name: "Add comment" }).click();
    await expect(comments).toContainText("Fixture the compost share is out of date.", {
      timeout: SLOW_MS,
    });
    await world.op(
      world.mira.id,
      "entry.add",
      { on: made.target, kind: "note", text: "Fixture checked against the bags." },
      "agent",
    );
    await expect(comments).toContainText("Fixture checked against the bags.", { timeout: SLOW_MS });
  });

  test("a page that a task holds: an agent's comment comes in, and the bin's Undo puts one back", async ({
    page,
    notes: world,
  }) => {
    const project = await projectOf(world, 2);
    const added = (await world.op(
      world.mira.id,
      "task.add",
      { tasks: [{ title: "Fixture sow the beds", under: project.id }] },
      "agent",
    )) as { tasks: { ref: string }[] };
    const task = added.tasks[0]?.ref ?? "";
    const made = (await world.op(
      world.mira.id,
      "page.write",
      {
        action: "create",
        on: task,
        title: "Fixture seeds",
        brief: "Fixture brief of a page",
        body: "Fixture sow in rows.",
        why: "fixture page",
      },
      "agent",
    )) as { target: string };
    await open(page, world, `/s/${world.mira.id}/page/${made.target}`);
    const comments = page.locator('[data-part="comments"]');
    await expect(comments.locator('[data-part="note-field"]')).toBeVisible();
    await world.op(
      world.mira.id,
      "entry.add",
      { on: made.target, kind: "note", text: "Fixture the rows are too close." },
      "agent",
    );
    const comment = comments.locator("li").filter({ hasText: "Fixture the rows are too close." });
    await expect(comment).toBeVisible({ timeout: SLOW_MS });
    await comment.locator('[data-part="remove-note"]').click();
    await expect(comment).toHaveCount(0, { timeout: SLOW_MS });
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(comment).toBeVisible({ timeout: SLOW_MS });
  });

  test("Older notes reads on past a long description, and a new note keeps the older ones shown", async ({
    page,
    notes: world,
  }) => {
    test.setTimeout(180_000);
    const made = (await world.op(
      world.mira.id,
      "group.manage",
      { action: "create", path: "Fixture long notes" },
      "user",
    )) as { project: { id: string } };
    const project = made.project;
    const { as_of } = (await world.op(world.mira.id, "space.status", {})) as { as_of: string };
    await world.op(
      world.mira.id,
      "page.write",
      {
        action: "set",
        target: project.id,
        description: "Fixture a rule of the project. ".repeat(200),
        base: as_of,
        why: "fixture description",
      },
      "user",
    );
    for (let i = 1; i <= 27; i += 1) {
      await world.op(
        world.mira.id,
        "entry.add",
        { on: project.id, kind: "note", text: `Fixture older note ${String(i)}.` },
        "agent",
      );
    }
    await open(page, world, notesOf(world, project.id));
    await expect(page.locator('[data-part="note-list"] > li')).toHaveCount(25, {
      timeout: SLOW_MS,
    });
    await page.locator('[data-part="notes-older"]').click();
    await expect(item(page, "Fixture older note 1.")).toBeVisible({ timeout: SLOW_MS });
    await agentNote(world, project.id, "Fixture the newest decision.");
    await expect(page.locator('[data-part="note-list"] > li').first()).toContainText(
      "Fixture the newest decision.",
      { timeout: SLOW_MS },
    );
    await expect(item(page, "Fixture older note 1.")).toBeVisible();
    await expect(page.locator('[data-part="note-list"] > li')).toHaveCount(28);
  });

  test("the space's Library holds the space's notes", async ({ page, notes: world }) => {
    await open(page, world, `/s/${world.mira.id}/library`);
    const notes = page.locator('[data-part="notes"]');
    await notes.locator("textarea").fill("Fixture quiet hours after 22:00.");
    await notes.locator("textarea").press("Enter");
    await expect(notes).toContainText("Fixture quiet hours after 22:00.", { timeout: SLOW_MS });
  });

  test("the Notes tab, a page's comments and the space's notes at 1,440 and 390 px, in both themes", async ({
    browser,
    notes: world,
  }) => {
    test.setTimeout(300_000);
    const project = await projectOf(world, 3);
    await agentNote(world, project.id, "Fixture every clinic's times stay in UTC with its zone.");
    await world.op(
      world.mira.id,
      "entry.add",
      {
        on: project.id,
        kind: "note",
        text: [
          "Fixture the export line:",
          "",
          "```",
          "fixture-export --zone=UTC ".repeat(12),
          "```",
        ].join("\n"),
      },
      "user",
    );
    await world.op(
      world.mira.id,
      "entry.add",
      { on: project.id, kind: "note", text: "Fixture agreed with the fitter: week 3." },
      "user",
    );
    const made = (await world.op(
      world.mira.id,
      "page.write",
      {
        action: "create",
        on: project.id,
        title: "Fixture zones",
        brief: "Fixture brief of a page",
        body: "# Zones\n\nFixture store UTC and the zone.",
        why: "fixture page",
      },
      "agent",
    )) as { target: string };
    await world.op(
      world.mira.id,
      "entry.add",
      { on: made.target, kind: "note", text: "Fixture the example zone is out of date." },
      "user",
    );
    await world.op(
      world.mira.id,
      "entry.add",
      { on: "space", kind: "note", text: "Fixture the space's quiet hours." },
      "user",
    );
    const sideways = (page: Page) =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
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
          await open(page, world, notesOf(world, project.id));
          if (width !== 1440) await page.setViewportSize({ width, height: 844 });
          await expect(item(page, "Fixture agreed with the fitter")).toBeVisible({
            timeout: SLOW_MS,
          });
          await picture(page, `notes-${theme}-${String(width)}.png`, { fullPage: true });
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ["main"])).toEqual([]);
          await page.goto(`${world.origin}/s/${world.mira.id}/page/${made.target}`);
          await expect(page.locator('[data-part="comments"]')).toContainText(
            "Fixture the example zone is out of date.",
            { timeout: SLOW_MS },
          );
          await picture(page, `comments-${theme}-${String(width)}.png`, { fullPage: true });
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ["main"])).toEqual([]);
          await page.goto(`${world.origin}/s/${world.mira.id}/library`);
          await expect(page.locator('[data-part="notes"]')).toContainText(
            "Fixture the space's quiet hours.",
            {
              timeout: SLOW_MS,
            },
          );
          await picture(page, `space-${theme}-${String(width)}.png`, { fullPage: true });
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ["main"])).toEqual([]);
        } finally {
          await context.close();
        }
      }
    });
  });
});

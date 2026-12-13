// A description's versions where it is read, against the real service: in a task's window and in a
// project's Library, an agent's rewrite, the way to the list in sight only while the pointer rests
// on the words, Changes, Show, Restore and its Undo, and an emptied description's way back to its
// words, a project's too;
// the pictures in Sumi and Washi at 1,440 and 390 px.
// Agents write through their own requests outside the page. Fixture text only.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import {
  atRest,
  eachTheme,
  picture,
  pictures,
  showsSpace,
  signIn,
  taskWindow,
  threadDrawn,
} from "./page.ts";
import { SLOW_MS, topProjects, type World } from "./world.ts";

const FIRST = "Fixture paint the shed blue, one coat.";
const REWRITTEN = "Fixture paint the shed green, two coats.";

let made = 0;

/** A task the person added with its description, which an agent then rewrote as `to`. Its reference. */
async function rewrittenTask(world: World, to = REWRITTEN): Promise<string> {
  made += 1;
  const added = (await world.op(world.mira.id, "task.add", {
    tasks: [{ title: `Fixture repaint the shed ${String(made)}`, description: FIRST }],
  })) as { tasks: { ref: string }[] };
  const ref = added.tasks[0]?.ref ?? "";
  const { as_of } = (await world.op(world.mira.id, "task.get", { task: ref })) as {
    as_of: string;
  };
  await world.op(
    world.mira.id,
    "task.update",
    {
      task: ref,
      description: { mode: "replace", text: to },
      reason: "the owner chose green",
      base: as_of,
    },
    "agent",
  );
  return ref;
}

/** Each width a test's pictures are taken at; one where none are taken. */
const widths = (): readonly number[] => (pictures() ? [1440, 390] : [1440]);

/** A picture of the page once its movements ended. */
async function shot(page: Page, name: string): Promise<void> {
  if (!pictures()) return;
  await atRest(page);
  await picture(page, name);
}

/** Opens `path` as the person; on a wide screen, once the space's name is drawn. */
async function open(page: Page, world: World, path: string): Promise<void> {
  await signIn(page, world, path);
  if ((page.viewportSize()?.width ?? 1440) >= 1024) await showsSpace(page, world.mira.name);
}

/**
 * The walk from the words at rest to a Restore and its Undo, in `words`, whose text `text` is, with
 * the pictures named after `name`.
 */
async function walk(page: Page, words: Locator, text: Locator, name: string): Promise<void> {
  const toggle = words.locator('[data-part="versions-toggle"]');
  await expect(toggle).toHaveCount(1, { timeout: SLOW_MS });
  // At rest the window shows nothing new: the way to the versions waits for the pointer.
  await page.mouse.move(0, 0);
  await expect(toggle).toHaveCSS("opacity", "0");
  await shot(page, `${name}-rest.png`);
  await text.hover();
  await expect(toggle).toHaveCSS("opacity", "1");
  await shot(page, `${name}-entry.png`);

  await toggle.click();
  const versions = words.locator('[data-part="version"]');
  await expect(versions.first()).toContainText("the owner chose green", { timeout: SLOW_MS });
  const listed = await versions.count();
  await shot(page, `${name}-list.png`);

  // Changes on the rewrite: the words it replaced struck through, the words it wrote underlined.
  await versions.first().locator('[data-part="version-changes"]').click();
  const changes = words.locator('[data-part="version-shown"]');
  await expect(changes.locator("del").first()).toContainText("blue");
  await expect(changes.locator("ins").first()).toContainText("green");
  await shot(page, `${name}-changes.png`);

  await versions.nth(1).locator('[data-part="version-show"]').click();
  const shown = words.locator('[data-part="version-shown"]');
  await expect(shown).toContainText(FIRST);
  await expect(shown).not.toContainText(REWRITTEN);
  await shot(page, `${name}-shown.png`);

  await shown.locator('[data-part="restore-shown"]').click();
  await expect(shown).toHaveCount(0, { timeout: SLOW_MS });
  // The focus stays by the words it brought back, not at the window's first control.
  await expect(toggle).toBeFocused();
  await expect(words).toContainText(FIRST);
  // The Restore is a new version on top, by the person.
  await expect(versions).toHaveCount(listed + 1, { timeout: SLOW_MS });
  await shot(page, `${name}-restored.png`);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(words).toContainText(REWRITTEN, { timeout: SLOW_MS });
}

test.describe("[A5.pages.e2e.description-versions] a description's versions where it is read", () => {
  test("a task's window: an agent's rewrite is shown, restored and undone", async ({
    page,
    world,
  }) => {
    await eachTheme(world, async (theme) => {
      for (const width of widths()) {
        await page.setViewportSize({ width, height: 900 });
        const ref = await rewrittenTask(world);
        await open(page, world, `/s/${world.mira.id}/task/${ref}`);
        const window = taskWindow(page, ref);
        await expect(window).toBeVisible({ timeout: SLOW_MS });
        await threadDrawn(window);
        const text = window.locator('[data-part="context"]');
        await walk(page, window, text, `task-${theme}-${String(width)}`);
      }
    });
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("an emptied description: its versions beside Add, and the earlier words restored", async ({
    page,
    world,
  }) => {
    const ref = await rewrittenTask(world, "");
    await open(page, world, `/s/${world.mira.id}/task/${ref}`);
    const window = taskWindow(page, ref);
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    await threadDrawn(window);
    const toggle = window.locator('[data-part="versions-toggle"]');
    // With no words to rest the pointer on, the way to the versions is in sight beside Add.
    await expect(window.locator('[data-part="add-context"]')).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(toggle).toHaveCSS("opacity", "1");
    await shot(page, "task-emptied-1440.png");

    await toggle.click();
    const versions = window.locator('[data-part="version"]');
    await expect(versions.first()).toContainText("the owner chose green", { timeout: SLOW_MS });
    await versions.nth(1).locator('[data-part="version-show"]').click();
    const shown = window.locator('[data-part="version-shown"]');
    await expect(shown).toContainText(FIRST);
    await shown.locator('[data-part="restore-shown"]').click();
    await expect(shown).toHaveCount(0, { timeout: SLOW_MS });
    await expect(window.locator('[data-part="context"]')).toContainText(FIRST);
  });

  test("a project's emptied description keeps its versions beside the empty field, with what the clear removed", async ({
    page,
    world,
  }) => {
    const project = (await topProjects(world)).find((a) => a.projects.length > 1)?.projects[1];
    if (project === undefined) throw new Error("the fixture has no second project");
    for (const words of [FIRST, ""]) {
      const { as_of } = (await world.op(world.mira.id, "page.read", { target: project.id })) as {
        as_of: string;
      };
      await world.op(world.mira.id, "page.write", {
        action: "set",
        target: project.id,
        description: words,
        base: as_of,
      });
    }
    await open(page, world, `/s/${world.mira.id}/project/${project.id}/library`);
    // An empty description waits behind Details, its versions beside it.
    await page.locator('[data-part="details"]').click();
    const field = page.locator('[data-part="description"]');
    const toggle = field.locator('[data-part="versions-toggle"]');
    await expect(toggle).toBeVisible({ timeout: SLOW_MS });
    await toggle.click();
    await field
      .locator('[data-part="version"]')
      .first()
      .locator('[data-part="version-changes"]')
      .click();
    await expect(field.locator('[data-part="version-shown"] del')).toContainText(FIRST);
  });

  test("a project's Library: its description's versions, shown, restored and undone", async ({
    page,
    world,
  }) => {
    const project = (await topProjects(world)).find((a) => a.projects.length > 0)?.projects[0];
    if (project === undefined) throw new Error("the fixture has no project");
    const set = async (words: string, as: "user" | "agent") => {
      const { as_of } = (await world.op(world.mira.id, "page.read", { target: project.id })) as {
        as_of: string;
      };
      await world.op(
        world.mira.id,
        "page.write",
        {
          action: "set",
          target: project.id,
          description: words,
          base: as_of,
          ...(as === "agent" ? { why: "the owner chose green" } : {}),
        },
        as,
      );
    };
    await eachTheme(world, async (theme) => {
      for (const width of widths()) {
        await page.setViewportSize({ width, height: 900 });
        await set(FIRST, "user");
        await set(REWRITTEN, "agent");
        await open(page, world, `/s/${world.mira.id}/project/${project.id}/library`);
        const field = page.locator('[data-part="description"]');
        await expect(field).toContainText(REWRITTEN, { timeout: SLOW_MS });
        // The list holds every version of the project's description, an earlier walk's too.
        await walk(page, field, field, `project-${theme}-${String(width)}`);
      }
    });
    await page.setViewportSize({ width: 1440, height: 900 });
  });
});

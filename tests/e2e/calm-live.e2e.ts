// Nothing that stands in view moves when a note arrives from elsewhere on the thread of the task a
// person reads, in its window and in the side panel. Against the demo space.
import { expect, type Page } from "@playwright/test";
import { DEMO_TITLES } from "../../packages/sample/src/index.ts";
import { demoOf, inView, standing } from "./calm.ts";
import { test } from "./fixture.ts";
import { signIn, taskWindow, threadDrawn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

/** An open task of the demo by its title: its reference and ID. */
async function taskOf(world: World, title: string): Promise<{ ref: string; id: string }> {
  const { rows } = (await world.op(demoOf(world), "task.search", { q: title })) as {
    rows: { kind: string; ref: string; id: string; title: string }[];
  };
  const task = rows.find((row) => row.kind === "task" && row.title === title);
  if (task === undefined) throw new Error(`the demo has no task "${title}"`);
  return task;
}

/** The project of the demo at `path`. */
async function projectOf(world: World, path: string): Promise<string> {
  const { projects } = (await world.op(demoOf(world), "group.manage", { action: "list" })) as {
    projects: { id: string; path: string }[];
  };
  const project = projects.find((p) => p.path === path);
  if (project === undefined) throw new Error(`the demo has no project "${path}"`);
  return project.id;
}

/**
 * Switches off the browser's own scroll anchoring. Each engine picks its anchor by its own rules,
 * and one that picks what a change removes keeps nothing: the page holds its place itself.
 */
async function noBrowserAnchoring(page: Page): Promise<void> {
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync("* { overflow-anchor: none !important }");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}

/** An agent's six progress lines on `ref`: its thread holds more than the six it first shows. */
async function longThread(world: World, ref: string): Promise<void> {
  for (let step = 1; step <= 6; step++) {
    const text = `Step ${String(step)} of the checkout fix checked (${test.info().project.name})`;
    await world.op(demoOf(world), "entry.add", { task: ref, text }, "agent");
  }
}

/** A note from an agent on `ref`, once the page holds it. */
async function noteArrives(page: Page, world: World, ref: string): Promise<void> {
  const text = `Checked the till on a small phone (${test.info().project.name})`;
  await world.op(demoOf(world), "entry.add", { task: ref, kind: "note", text }, "agent");
  await expect(page.getByText(text)).toBeAttached({ timeout: SLOW_MS });
}

test.describe("[A7.calm.live] What stands in view stays where it is when a change arrives from elsewhere", () => {
  test("a note on the thread of a task's window, read from its first entry shown", async ({
    page,
    demo: world,
  }) => {
    const { ref } = await taskOf(world, DEMO_TITLES.answered);
    await longThread(world, ref);
    await signIn(page, world, `/s/${demoOf(world)}/task/${ref}`);
    await noBrowserAnchoring(page);
    const window = taskWindow(page, ref);
    await threadDrawn(window);
    await window
      .getByRole("list", { name: "Updates" })
      .locator(":scope > li")
      .first()
      .evaluate((entry) => {
        entry.scrollIntoView({ block: "start" });
      });
    await standing(page);
    const moved = await inView(page);
    await noteArrives(page, world, ref);
    await standing(page);
    expect(await moved()).toEqual([]);
  });

  test("a note on the thread of a task in the side panel", async ({ page, demo: world }) => {
    const { ref } = await taskOf(world, DEMO_TITLES.answered);
    await longThread(world, ref);
    const shop = await projectOf(world, "Wrenfield Books/Web shop");
    await signIn(page, world, `/s/${demoOf(world)}/project/${shop}`);
    await page
      .locator(`main li[data-task="${ref}"] [data-part="title"]`)
      .click({ modifiers: ["ControlOrMeta"] });
    const shown = page.locator(`aside[data-panel] [data-part="panel-task"][data-ref="${ref}"]`);
    await threadDrawn(shown);
    await noBrowserAnchoring(page);
    await standing(page);
    const moved = await inView(page);
    await noteArrives(page, world, ref);
    await standing(page);
    expect(await moved()).toEqual([]);
  });
});

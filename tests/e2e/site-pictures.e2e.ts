// The pictures the site (site/) shows, taken from the Mira sample made that day against the real
// service: Today with an agent's question, a task's window and Activity, in Washi and in Sumi.
// Taken on request only, when the product's look changed, into site/pictures/:
//
//   TTASKS_SITE_PICTURES=1 pnpm e2e tests/e2e/site-pictures.e2e.ts --project=chromium
//
// The phone's picture there is one the phone's emulator tests took.
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { FAKE_INSTANCE } from "./fake-terminal.ts";
import { day } from "./days.ts";
import { built, test } from "./fixture.ts";
import { eachTheme, taskWindow, picture, openTask, promptField } from "./page.ts";
import { SLOW_MS, startWorld } from "./world.ts";

/** The window's task, due today: filed, with a brief, a description, subtasks, a session and a run. */
const TASK = {
  title: "Check the portal's appointment times",
  brief: "Next: tell the clinic the times are right again",
  under: "lumen/clinic-sync",
  priority: 1,
  effort: "M",
};
const DESCRIPTION =
  "Since the change to summer time, the portal showed some appointments an hour late. " +
  "The fix went out on Sunday.";
const SUBTASKS = [
  "Compare a week of times with the clinic's calendar",
  "Tell the clinic it is fixed",
];
const REQUEST = "Compare the portal's times with the clinic's calendar since Sunday.";
const SITE_PICTURES = fileURLToPath(new URL("../../site/pictures/", import.meta.url));

test.skip(process.env["TTASKS_SITE_PICTURES"] === undefined, "taken on request only");

test("[A7.site.pictures] the site's pictures of the sample, in Washi and Sumi @one-browser", async ({
  page,
}) => {
  test.skip(test.info().project.name !== "chromium", "pictures are taken in Chromium");
  const world = await startWorld(built(), {
    runs: true,
    codexLabel: "Codex",
    oddCorners: false,
    // A test's sample keeps the dates of 2 November: taken later, the page would show weeks of neglect.
    sampleNow: true,
  });
  try {
    const space = world.mira.id;
    await page.setViewportSize({ width: 1440, height: 900 });
    const added = (await world.op(space, "task.add", {
      tasks: [{ ...TASK, due: day(0).iso }],
    })) as {
      tasks: { ref: string }[];
    };
    const task = added.tasks[0]?.ref ?? "";
    const { as_of } = (await world.op(space, "task.get", { task })) as { as_of: string };
    await world.op(space, "task.update", {
      task,
      base: as_of,
      description: { mode: "replace", text: DESCRIPTION },
    });
    await world.op(space, "task.add", { tasks: SUBTASKS.map((title) => ({ title, under: task })) });
    await world.op(space, "launch.open", { task, instance: FAKE_INSTANCE.key });
    world.codex(task, ["plain"]);
    const window = await openTask(page, world, task);
    await promptField(window).fill(REQUEST);
    await window
      .getByRole("toolbar", { name: "Act on this task" })
      .getByRole("button", { name: "Run with Codex" })
      .click();
    await expect(window.locator('[data-entry="run"] [data-part="run-state"]')).toContainText(
      "Done.",
      { timeout: SLOW_MS },
    );
    // The session ends as the fake agent quits: the window offers Open again, not another one.
    await expect(window.getByText("Opened in Claude Code")).toBeVisible({ timeout: SLOW_MS });
    await expect(window.getByText(/· running/)).toHaveCount(0, { timeout: SLOW_MS });

    const save = async (name: string) => {
      // A window fades in: taken during it, the page under it shows through.
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
      await picture(page, name);
      copyFileSync(test.info().outputPath(name), `${SITE_PICTURES}${name}`);
    };
    await eachTheme(
      world,
      async (theme) => {
        await page.goto(`${world.origin}/s/${space}/today`);
        await expect(page.getByRole("heading", { name: "Needs you" })).toBeVisible({
          timeout: SLOW_MS,
        });
        await save(`today-${theme}.png`);
        await page.goto(`${world.origin}/s/${space}/task/${task}`);
        await expect(taskWindow(page, task).locator('[data-entry="run"]')).toBeVisible({
          timeout: SLOW_MS,
        });
        await save(`task-${theme}.png`);
        await page.goto(`${world.origin}/s/${space}/activity`);
        await expect(page.locator("main li").first()).toBeVisible({ timeout: SLOW_MS });
        await save(`activity-${theme}.png`);
      },
      ["washi", "sumi"],
    );
  } finally {
    await world.close();
  }
});

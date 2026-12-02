// The pictures the site (site/) shows, taken from the Mira sample against the real service: Today
// with an agent's question, a task's window and Activity, in Washi and in Sumi. Taken on request
// only, when the product's look changed, into site/pictures/:
//
//   TTASKS_SITE_PICTURES=1 pnpm e2e tests/e2e/site-pictures.e2e.ts --project=chromium
//
// The phone's picture there is one the phone's emulator tests took.
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { test } from "./fixture.ts";
import { eachTheme, openTask, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS } from "./world.ts";

const BRIEF = "Next: compare the fixed export with last month's";
const DESCRIPTION =
  "Since the change to summer time, the invoice export lists some appointments an hour late. " +
  "The export writes local times without their zone.";
const SUBTASKS = ["Compare the totals with last month's export", "Tell the clinic it is fixed"];
const SITE_PICTURES = fileURLToPath(new URL("../../site/pictures/", import.meta.url));

test.skip(process.env["TTASKS_SITE_PICTURES"] === undefined, "taken on request only");

test("[A7.site.pictures] the site's pictures of the sample, in Washi and Sumi @one-browser", async ({
  page,
  world,
}) => {
  test.skip(test.info().project.name !== "chromium", "pictures are taken in Chromium");
  await page.setViewportSize({ width: 1440, height: 900 });
  // The window shown is the sample's task with an agent's run, filed in a project, with a brief,
  // a description and subtasks: a task as a person has it in front of them.
  const task = world.launched;
  const { as_of } = (await world.op(world.mira.id, "task.get", { task })) as { as_of: string };
  await world.op(world.mira.id, "task.update", {
    task,
    base: as_of,
    set: { under: "lumen/clinic-sync", status: "open", brief: BRIEF },
    description: { mode: "replace", text: DESCRIPTION },
  });
  await world.op(world.mira.id, "task.add", {
    tasks: SUBTASKS.map((title) => ({ title, under: task })),
  });
  await signIn(page, world, `/s/${world.mira.id}/today`);
  await showsSpace(page, world.mira.name);
  const save = async (name: string) => {
    await picture(page, name);
    copyFileSync(test.info().outputPath(name), `${SITE_PICTURES}${name}`);
  };
  await eachTheme(
    world,
    async (theme) => {
      await page.goto(`${world.origin}/s/${world.mira.id}/today`);
      await expect(page.getByRole("heading", { name: "Needs you" })).toBeVisible({
        timeout: SLOW_MS,
      });
      await save(`today-${theme}.png`);
      await openTask(page, world, task);
      await save(`task-${theme}.png`);
      await page.goto(`${world.origin}/s/${world.mira.id}/activity`);
      await expect(page.locator("main li").first()).toBeVisible({ timeout: SLOW_MS });
      await save(`activity-${theme}.png`);
    },
    ["washi", "sumi"],
  );
});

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
import { eachTheme, openRow, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS } from "./world.ts";

const CLINIC = "Answer the clinic about sync delays";
const SITE_PICTURES = fileURLToPath(new URL("../../site/pictures/", import.meta.url));

test.skip(process.env["TTASKS_SITE_PICTURES"] === undefined, "taken on request only");

test("[A7.site.pictures] the site's pictures of the sample, in Washi and Sumi @one-browser", async ({
  page,
  world,
}) => {
  test.skip(test.info().project.name !== "chromium", "pictures are taken in Chromium");
  await page.setViewportSize({ width: 1440, height: 900 });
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
      const row = page.locator("main li[data-task]").filter({ hasText: CLINIC });
      await openRow(page, (await row.getAttribute("data-task")) ?? "");
      await save(`task-${theme}.png`);
      await page.goto(`${world.origin}/s/${world.mira.id}/activity`);
      await expect(page.locator("main li").first()).toBeVisible({ timeout: SLOW_MS });
      await save(`activity-${theme}.png`);
    },
    ["washi", "sumi"],
  );
});

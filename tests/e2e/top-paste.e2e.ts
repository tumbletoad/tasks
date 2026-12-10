// A paste into the top field that is more than a title, against the real service: its first line
// is the title, the rest is said under the field and kept across a reload, and the task added has
// it as its context. Only Chromium lets a page make a paste event that carries text. Fixture text
// only.
import { expect, type Locator } from "@playwright/test";
import { test } from "./fixture.ts";
import { axeFound, eachTheme, picture, quickAdd, showsSpace, signIn } from "./page.ts";
import { SLOW_MS } from "./world.ts";

async function paste(field: Locator, words: string): Promise<void> {
  await field.evaluate((input, pasted) => {
    const data = new DataTransfer();
    data.setData("text/plain", pasted);
    input.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, words);
}

const MAIL = [
  "Fixture: the clinic's export shifts by an hour",
  "The times in the weekly export are an hour late since the change of clocks.",
  "Fixture second paragraph that must not be lost.",
].join("\n");

test.describe("[A5.top.e2e.paste] a paste that is more than a title loses no word", () => {
  test.skip(
    ({ browserName }) => browserName !== "chromium",
    "only Chromium makes a paste event that carries text",
  );

  test("the first line is the title, the rest is said under the field, kept across a reload, and becomes the task's description", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const field = await quickAdd(page);
    await paste(field, MAIL);
    await expect(field).toHaveValue("Fixture: the clinic's export shifts by an hour");
    const rest = page.locator('[data-part="top-rest"]');
    await expect(rest).toContainText("The rest goes in the task's description:");
    await expect(rest).toContainText("The times in the weekly export");

    await page.reload();
    await quickAdd(page);
    await expect(field).toHaveValue("Fixture: the clinic's export shifts by an hour", {
      timeout: SLOW_MS,
    });
    await expect(rest).toBeVisible();

    await field.press("Enter");
    await expect(field).toHaveValue("", { timeout: SLOW_MS });
    await expect(rest).toHaveCount(0);
    const row = page.locator("main li[data-task]", { hasText: "clinic's export shifts" });
    await row.locator('[data-part="title"]').click();
    await expect(page.locator('[data-part="window-dialog"] [data-part="context"]')).toContainText(
      "Fixture second paragraph that must not be lost.",
      { timeout: SLOW_MS },
    );
  });

  test("the rest can be left out, and a paste that fits is the field's as it is", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const field = await quickAdd(page);
    await paste(field, MAIL);
    await page.getByRole("button", { name: "Leave the rest of the paste out" }).click();
    await expect(page.locator('[data-part="top-rest"]')).toHaveCount(0);
    await expect(field).toBeFocused();
    await field.fill("");
    await paste(field, "Fixture one short line");
    await expect(page.locator('[data-part="top-rest"]')).toHaveCount(0);
  });

  test("a switch to Search and back keeps the whole draft: the title, the rest of the paste and a shortcut kept as text", async ({
    page,
    world,
  }) => {
    const title = "Fixture: the clinic's export shifts by an hour p2";
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const field = await quickAdd(page);
    await paste(field, MAIL);
    await page.keyboard.type(" p2");
    await page.getByRole("button", { name: "Keep p2 as text" }).click();
    await page.getByRole("button", { name: "Search instead" }).click();
    const search = page.getByRole("textbox", { name: "Search" });
    await expect(search).toHaveValue(title);
    await search.fill("weekly export");
    await expect(page).toHaveURL(/\/search$/u);

    await page.getByRole("button", { name: "Quick add" }).click();
    await expect(field).toHaveValue(title);
    await expect(page.locator('[data-part="top-rest"]')).toContainText(
      "The times in the weekly export",
    );
    await expect(page.locator("#top-capture li")).toHaveCount(0);
  });

  test("the field with the rest of a paste at 1,440 and 390 px in both themes", async ({
    browser,
    world,
  }) => {
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          bypassCSP: true,
          viewport: { width, height: 844 },
          reducedMotion: "reduce",
        });
        try {
          const page = await context.newPage();
          await signIn(page, world, `/s/${world.mira.id}/inbox`);
          const field = await quickAdd(page);
          await paste(field, MAIL);
          await expect(page.locator('[data-part="top-rest"]')).toBeVisible();
          await picture(page, `top-paste-${theme}-${String(width)}.png`);
          expect(await axeFound(page, ["header"])).toEqual([]);
          await page.getByRole("button", { name: "Leave the rest of the paste out" }).click();
        } finally {
          await context.close();
        }
      }
    });
  });
});

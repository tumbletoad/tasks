// What a person types goes where they meant: Escape in a description keeps its words as a draft and
// gives the focus back to the pen; the first Down in a place picker stays on the marked match;
// Enter in the top field takes the marked project before it adds, and Escape closes its list first.
// Made-up text.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import {
  quickAdd,
  eachTheme,
  picture,
  showsSpace,
  signIn,
  taskOn,
  taskWindow,
  threadDrawn,
} from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

interface Added {
  readonly tasks: readonly { readonly ref: string }[];
}

async function addTask(world: World, title: string): Promise<string> {
  const added = (await world.op(world.mira.id, "task.add", {
    tasks: [{ title, under: "lumen" }],
  })) as Added;
  return added.tasks[0]?.ref ?? "";
}

const toast = (page: Page) => page.locator('[data-part="toast-text"]');

test.describe("[A5.text.escape.e2e] Escape in a description keeps the words typed", () => {
  test("the box closes on Escape with the words kept as its draft, said beside its pen, and the focus on that pen; they are there when the window opens again and save then; Escape in the one-line brief lets go", async ({
    page,
    world,
  }) => {
    const ref = await addTask(world, `Pack the archive boxes (${test.info().project.name})`);
    await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
    await showsSpace(page, world.mira.name);
    const window = taskWindow(page, ref);
    await threadDrawn(window);
    const box = window.locator('[data-part="text-edit"]');
    const addDescription = window.getByRole("button", { name: "Add a description" });

    await addDescription.click();
    await page.keyboard.type("Two boxes for the letters, one for the photos");
    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
    await expect(window).toBeVisible();
    await expect(addDescription).toBeFocused();
    await expect(toast(page)).toHaveCount(0);
    // The closed box says its words wait, with them, Copy and Discard.
    const kept = window.locator('[data-part="draft-kept"]');
    await expect(kept).toContainText("Draft kept");
    await expect(kept.locator('[data-part="draft-kept-value"]')).toHaveText(
      "Two boxes for the letters, one for the photos",
    );
    await expect(kept.locator('[data-part="discard-draft"]')).toBeVisible();
    await eachTheme(world, async (theme) => {
      await picture(window, `escape-description-kept-${theme}.png`);
    });

    // The window closed and opened again: the box is open on the words, as after Back.
    await page.keyboard.press("Escape");
    await expect(window).toHaveCount(0);
    await taskOn(page, ref).locator('[data-part="title"]').click();
    await expect(box).toHaveValue("Two boxes for the letters, one for the photos", {
      timeout: SLOW_MS,
    });
    await box.focus();
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(toast(page)).toHaveText("Description changed");
    await expect(window.locator('[data-part="context"]')).toContainText("one for the photos");
    await expect(kept).toHaveCount(0);

    // The brief is one line: Escape lets its words go.
    await window.getByRole("button", { name: "Add a brief" }).click();
    await page.keyboard.type("Before the move");
    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
    await window.getByRole("button", { name: "Add a brief" }).click();
    await expect(box).toHaveValue("");
  });
});

test.describe("[A5.place.picker.down.e2e] The first Down after typing stays on the marked place", () => {
  test("typed, Down and Enter files the task in the match; a second Down reaches New project", async ({
    page,
    world,
  }) => {
    const ref = await addTask(world, `Sort the seed packets (${test.info().project.name})`);
    await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
    await showsSpace(page, world.mira.name);
    const window = taskWindow(page, ref);
    await threadDrawn(window);
    const pill = window.locator('[data-part="area"]');
    const path = window.locator('[data-part="window-path"]');
    const options = page.getByRole("option");

    await pill.click();
    await page.keyboard.type("Gard");
    await expect(options.first()).toHaveAttribute("data-focused", "true");
    await page.keyboard.press("ArrowDown");
    await expect(options.first()).toHaveAttribute("data-focused", "true");
    await expect(options.first()).toContainText("Garden");
    await picture(page, "picker-down-stays.png");
    await page.keyboard.press("Enter");
    await expect(path).toContainText("Garden");

    // The second Down goes on, to New project; Escape leaves it unmade.
    await pill.click();
    await page.keyboard.type("Gard");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(page.locator('[data-part="new-area"]')).toHaveAttribute("data-focused", "true");
    await page.keyboard.press("Escape");
    await expect(path).toContainText("Garden");
  });
});

test.describe("[A5.capture.suggest.enter.e2e] Enter in the top field takes the marked project first", () => {
  test("a #word that begins a project: Enter takes the marked suggestion, the next Enter adds the task there; a #word that names one adds at once; beside a project already chosen nothing is marked and Tab takes the first suggestion; the arrows move the mark and Escape closes the list", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const field = await quickAdd(page);
    const marked = page.locator('#top-capture [role="option"][data-marked]');

    await field.fill(`Rake the leaves (${tag}) #gard`);
    await expect(marked).toHaveText("#garden");
    await picture(page, "suggestion-marked.png");
    await field.press("Enter");
    await expect(field).toHaveValue(`Rake the leaves (${tag}) #garden `);
    await expect(page.locator("#top-capture li")).toContainText(["Garden"]);
    await field.press("Enter");
    await expect(field).toHaveValue("");
    await expect(toast(page)).toContainText("Garden");

    await field.fill(`Mulch the beds (${tag}) #garden`);
    await expect(marked).toHaveCount(0);
    await field.press("Enter");
    await expect(field).toHaveValue("");

    // A second #word beside a project already chosen marks nothing: Enter would not make it the
    // project. Tab still takes the first suggestion.
    await field.fill(`Water the pots (${tag}) #garden #lum`);
    await expect(page.locator('#top-capture [role="option"]').first()).toHaveText("#lumen");
    await expect(marked).toHaveCount(0);
    await field.press("Tab");
    await expect(field).toHaveValue(`Water the pots (${tag}) #garden #lumen `);

    // The arrows move the mark round the list; Escape closes the list before the quick add.
    const options = page.locator('#top-capture [role="option"]');
    await field.fill(`Feed the hens (${tag}) #`);
    await expect(options.first()).toHaveAttribute("data-marked", "true");
    await field.press("ArrowDown");
    await expect(options.nth(1)).toHaveAttribute("data-marked", "true");
    await field.press("ArrowUp");
    await field.press("ArrowUp");
    await expect(options.last()).toHaveAttribute("data-marked", "true");
    await field.press("Escape");
    await expect(options).toHaveCount(0);
    await expect(field).toHaveValue(`Feed the hens (${tag}) #`);
    await field.press("Escape");
    await expect(page.getByRole("textbox", { name: "Search" })).toBeFocused();
  });
});

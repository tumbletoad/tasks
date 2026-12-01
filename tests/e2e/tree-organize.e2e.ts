// Organising a tree space from the page, as a person does with mouse and keyboard: a project made
// at the top and inside another one, a task captured into a project at any depth by its name, and a
// task filed into a project the card's picker makes, a project renamed where its name stands and
// moved with all it holds. Then the dialog, the pickers, the pen and Move to… at 1,440 and 390 px.
// Made-up text only.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { axeFound, eachTheme, picture, signIn, taskWindow } from "./page.ts";
import type { TreeSpace } from "./tree.ts";
import { SLOW_MS, type SpaceInfo, type World } from "./world.ts";

type Tree = TreeSpace & SpaceInfo;

const menu = (page: Page) => page.getByRole("navigation", { name: "Views and projects" });
const entry = (page: Page, name: string) =>
  menu(page).getByRole("link", { name: new RegExp(`^${name}, `) });
const crumbs = (page: Page) => page.locator('[data-part="crumbs"]');
const main = (page: Page) => page.getByRole("main");
const toast = (page: Page) => page.locator('[data-part="toast-text"]');
const toastAction = (page: Page) => page.locator('[data-part="toast-action"]');
const moveTo = (page: Page) => main(page).getByRole("button", { name: "Move to…" });
const pen = (page: Page) => crumbs(page).getByRole("button", { name: "Rename the project" });
const adding = (page: Page) => page.getByRole("textbox", { name: "New task" });
const dialog = (page: Page) => page.getByRole("dialog", { name: "New project" });
/** The place list's choices, apart from the folder chooser's. */
const places = (page: Page) => page.getByRole("listbox", { name: "Project" }).getByRole("option");
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

function treeOf(world: World): Tree {
  if (world.tree === undefined) throw new Error("the world has no tree space");
  return world.tree;
}

async function open(page: Page, world: World, path: string): Promise<void> {
  const tree = treeOf(world);
  await signIn(page, world, `/s/${tree.id}${path}`);
  await expect(
    menu(page).getByRole("button", { name: new RegExp(`^Space ${tree.name}[.] `) }),
  ).toBeVisible({ timeout: SLOW_MS });
}

test.describe("[S2.tree.web.organize] a tree space organised from the page, with no area in sight", () => {
  test("a project at the top and one inside another, a capture into any depth by its name, and a project the card's picker makes", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await open(page, world, "/today");

    // The foot's New project: a name, and the top level unless another place is chosen.
    await menu(page).getByRole("button", { name: "New project", exact: true }).click();
    await expect(dialog(page).getByRole("textbox", { name: "Name" })).toBeFocused();
    await expect(dialog(page).getByRole("button", { name: "Place, Top level" })).toBeVisible();
    await expect(dialog(page)).not.toContainText(/area/iu);
    await dialog(page).getByRole("textbox", { name: "Name" }).fill("Garden");
    await dialog(page).getByRole("button", { name: "Add project" }).click();
    await expect(crumbs(page).getByRole("listitem")).toHaveText(["Garden"], { timeout: SLOW_MS });
    await expect(toast(page)).toHaveText("Project Garden added");
    await expect(
      menu(page).locator('ul[data-group="projects"] > li').getByRole("link", { name: "Garden" }),
    ).toBeVisible();

    // From a project's screen it goes inside that project, or wherever the person chooses: a
    // path typed with slashes finds its place.
    await main(page).getByRole("button", { name: "New project in Garden" }).click();
    const place = dialog(page).getByRole("button", { name: "Place, Garden" });
    await place.click();
    await page.keyboard.type("renovation/kitchen");
    await expect(places(page).first()).toHaveText("Home › Renovation › Kitchen");
    await page.keyboard.press("Enter");
    await expect(
      dialog(page).getByRole("button", { name: "Place, Home › Renovation › Kitchen" }),
    ).toBeFocused();
    await dialog(page).getByRole("textbox", { name: "Name" }).fill("Larder");
    await page.keyboard.press("Enter");
    await expect(crumbs(page).getByRole("listitem")).toHaveText(
      ["Home", "Renovation", "Kitchen", "Larder"],
      { timeout: SLOW_MS },
    );

    // A capture names the fourth level by its name alone, suggested as it is typed.
    await menu(page).getByRole("link", { name: "Today" }).click();
    await adding(page).fill("Label the jars #lar");
    await expect(page.getByRole("group", { name: "Projects" })).toHaveText("#larder");
    await page.keyboard.press("Tab");
    await expect(adding(page)).toHaveValue("Label the jars #larder ");
    await page.keyboard.press("Enter");
    await expect(toast(page)).toHaveText("Added to Home › Renovation › Kitchen › Larder");
    await page.goto(`${world.origin}/s/${tree.id}/project/${tree.kitchen.id}`);
    await menu(page).getByRole("button", { name: "Unfold Kitchen" }).click();
    await expect(entry(page, "Larder")).toHaveAccessibleName("Larder, 1 task");

    // The card's picker makes a project at the top of a name no project has, and files the task
    // there.
    await page.goto(`${world.origin}/s/${tree.id}/task/${tree.rivers.ref}`);
    const card = taskWindow(page, tree.rivers.ref);
    await card.getByRole("button", { name: "Project, Writing › Essays" }).click();
    await expect(page.getByRole("searchbox", { name: "Find a project" })).toBeFocused();
    await page.keyboard.type("Shed");
    await expect(page.getByRole("option")).toHaveText(["New project “Shed”"]);
    await page.keyboard.press("Enter");
    await expect(card.getByRole("button", { name: "Project, Shed" })).toBeVisible({
      timeout: SLOW_MS,
    });
    await expect(entry(page, "Shed")).toHaveAccessibleName("Shed, 1 task");
    await expect(card).not.toContainText(/\barea\b/iu);
  });

  test("New project, its place and the card's picker at 1,440 and 390 px: nothing sideways, no violation", async ({
    browser,
    tree: world,
  }) => {
    test.setTimeout(300_000);
    const tree = treeOf(world);
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          bypassCSP: true,
          viewport: { width, height: width === 1440 ? 1000 : 844 },
          reducedMotion: "reduce",
        });
        try {
          const page = await context.newPage();
          const name = (what: string) => `organize-${what}-${theme}-${String(width)}.png`;
          await signIn(page, world, `/s/${tree.id}/project/${tree.kitchen.id}`);
          await main(page).getByRole("button", { name: "New project in Kitchen" }).click();
          await expect(dialog(page).getByRole("textbox", { name: "Name" })).toBeFocused({
            timeout: SLOW_MS,
          });
          expect(await axeFound(page)).toEqual([]);
          await picture(page, name("new-project"));
          // On a phone the place is behind Details; the path above the name says it.
          if (width === 390) await dialog(page).locator('[data-part="window-details"]').click();
          await dialog(page)
            .getByRole("button", { name: "Place, Home › Renovation › Kitchen" })
            .click();
          await expect(places(page).first()).toHaveText("Top level");
          await picture(page, name("new-project-in"));
          await page.keyboard.press("Escape");
          await expect(page.getByRole("listbox", { name: "Project" })).toHaveCount(0);
          await dialog(page).locator('[data-part="window-close"]').click();
          await expect(dialog(page)).toHaveCount(0);

          await page.goto(`${world.origin}/s/${tree.id}/task/${tree.handles.ref}`);
          const card = taskWindow(page, tree.handles.ref);
          // On a phone the properties are behind Details.
          if (width === 390) await card.locator('[data-part="window-details"]').click();
          await card.getByRole("button", { name: "Project, Home › Renovation › Kitchen" }).click();
          await page.keyboard.type("Pan");
          await expect(page.getByRole("option")).toHaveText(["New project “Pan”"]);
          await picture(page, name("card-picker"));
          expect(await sideways(page)).toBe(0);
        } finally {
          await context.close();
        }
      }
    });
  });

  test("a project whose name holds a slash is found as written, and by its path", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const made = (await world.op(tree.id, "group.manage", {
      action: "create",
      path: `${tree.kitchen.id}/Pots`,
    })) as { as_of: string; project: { id: string } };
    await world.op(tree.id, "group.manage", {
      action: "rename",
      path: made.project.id,
      to: "Pots/Pans",
      base: made.as_of,
    });
    await open(page, world, `/task/${tree.electrician.ref}`);
    const card = taskWindow(page, tree.electrician.ref);
    const pill = card.getByRole("button", { name: "Project, Home › Renovation" });
    for (const typed of ["Pots/Pans", "kitchen/pots"]) {
      await pill.click();
      await page.keyboard.type(typed);
      await expect(page.getByRole("option")).toHaveText([
        "Home › Renovation › Kitchen › Pots/Pans",
      ]);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await expect(pill).toBeFocused();
    }
    await pill.click();
    await page.keyboard.type("Pots/Pans");
    await page.keyboard.press("Enter");
    await expect(
      card.getByRole("button", { name: "Project, Home › Renovation › Kitchen › Pots/Pans" }),
    ).toBeVisible({
      timeout: SLOW_MS,
    });
  });

  test("a project renamed where its name stands and back, and moved with everything under it to another project and to the top", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const status = page.locator('[data-part="project-status"]');
    await open(page, world, `/project/${tree.kitchen.id}`);
    await expect(status).toContainText("open", { timeout: SLOW_MS });
    const before = await status.innerText();

    // Renamed in place, and back the same way: a rename is not a step Undo takes.
    const box = page.getByRole("textbox", { name: "Name" });
    for (const [was, now] of [
      ["Kitchen", "Galley"],
      ["Galley", "Kitchen"],
    ] as const) {
      await pen(page).click();
      await expect(box).toHaveValue(was);
      await box.fill(now);
      await box.press("Enter");
      await expect(toast(page)).toHaveText(`Renamed to ${now}`);
      await expect(toastAction(page)).toHaveCount(0);
      await expect(crumbs(page).getByRole("listitem").last()).toHaveText(now);
      await expect(entry(page, now)).toBeVisible();
    }

    // Move to… offers the top and every other live project, never itself or what is under it.
    await moveTo(page).click();
    await expect(page.getByRole("searchbox", { name: "Find a project" })).toBeFocused();
    await expect(page.getByRole("option")).toHaveText([
      "Top level",
      "Home",
      "Home › Renovation",
      "Writing",
      "Writing › Essays",
      ...(await page.getByRole("option").allInnerTexts()).slice(5),
    ]);
    await expect(page.getByRole("option", { name: /Kitchen/u })).toHaveCount(0);
    await page.keyboard.type("writ");
    await expect(page.getByRole("option").first()).toHaveText("Writing");
    await page.keyboard.press("Enter");
    await expect(toast(page)).toHaveText("Moved to Writing");
    await expect(crumbs(page).getByRole("listitem")).toHaveText(["Writing", "Kitchen"]);
    // Its tasks and the projects under it came along.
    await expect(status).toHaveText(before);
    await expect(
      menu(page)
        .locator(`li[data-node="${tree.writing.id}"]`)
        .getByRole("link", { name: /^Kitchen, / }),
    ).toBeVisible();

    // To the top: the first choice.
    await moveTo(page).click();
    await page.getByRole("option", { name: "Top level" }).click();
    await expect(toast(page)).toHaveText("Moved to Top level");
    await expect(crumbs(page).getByRole("listitem")).toHaveText(["Kitchen"]);
    await expect(
      menu(page)
        .locator('ul[data-group="projects"] > li')
        .getByRole("link", { name: /^Kitchen, / }),
    ).toBeVisible();
  });

  test("the pen in the crumbs and Move to… at 1,440 and 390 px: nothing sideways, no violation", async ({
    browser,
    tree: world,
  }) => {
    test.setTimeout(300_000);
    const tree = treeOf(world);
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          bypassCSP: true,
          viewport: { width, height: width === 1440 ? 1000 : 844 },
          reducedMotion: "reduce",
        });
        try {
          const page = await context.newPage();
          const name = (what: string) => `organize-${what}-${theme}-${String(width)}.png`;
          await signIn(page, world, `/s/${tree.id}/project/${tree.worktop.id}`);
          await expect(pen(page)).toBeVisible({ timeout: SLOW_MS });
          await expect(moveTo(page)).toBeVisible();
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ["main"])).toEqual([]);
          await picture(page, name("head"));
          await pen(page).click();
          await expect(page.getByRole("textbox", { name: "Name" })).toBeFocused();
          expect(await sideways(page)).toBe(0);
          await picture(page, name("rename"));
          await page.keyboard.press("Escape");
          await expect(pen(page)).toBeVisible();
          await moveTo(page).click();
          await expect(page.getByRole("option").first()).toHaveText("Top level");
          expect(await sideways(page)).toBe(0);
          await picture(page, name("move-to"));
        } finally {
          await context.close();
        }
      }
    });
  });

  test("a project inside an archived one offers no new project, no rename and no move until it is back", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const { as_of: base } = (await world.op(tree.id, "group.manage", { action: "list" })) as {
      as_of: string;
    };
    await world.op(tree.id, "group.manage", { action: "archive", path: tree.writing.id, base });
    await open(page, world, `/project/${tree.essays.id}`);
    await expect(page.locator('[data-part="archived-line"]')).toBeVisible({ timeout: SLOW_MS });
    await expect(pen(page)).toHaveCount(0);
    await expect(moveTo(page)).toHaveCount(0);
    await expect(main(page).getByRole("button", { name: /^New project in / })).toHaveCount(0);
    await page.locator('[data-part="archived-line"]').getByRole("button").click();
    await expect(pen(page)).toBeVisible({ timeout: SLOW_MS });
    await expect(moveTo(page)).toBeVisible();
  });

  test("New project takes its folder in the same write, named after it unless named", async ({
    page,
    tree: world,
  }) => {
    const root = mkdtempSync(join(tmpdir(), "ttasks-e2e-tree-folder-"));
    const folder = join(root, "Herb garden");
    mkdirSync(folder);
    try {
      await open(page, world, "/today");
      await menu(page).getByRole("button", { name: "New project", exact: true }).click();
      await dialog(page).getByRole("button", { name: "Choose folder (optional)" }).click();
      await dialog(page).getByRole("combobox", { name: "Folder" }).fill(folder);
      // The folder names it when no name is typed.
      await expect(dialog(page).getByRole("textbox", { name: "Name" })).toHaveValue(
        basename(folder),
      );
      await dialog(page).getByRole("button", { name: "Add project" }).click();
      await expect(crumbs(page).getByRole("listitem")).toHaveText([basename(folder)], {
        timeout: SLOW_MS,
      });
      const line = main(page).locator('[data-part="project-folder"]');
      await expect(line).toHaveAttribute("data-state", "here", { timeout: SLOW_MS });
      await expect(line).toContainText(basename(folder));
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 60, retryDelay: 250 });
    }
  });

  test("no word area anywhere a person looks on a tree space: the side menu, the lists, a project's screen and Library, a card, the capture and an archived project's line", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    // Every word on the page and in what a screen reader or a tip says.
    const areaWords = () =>
      page.evaluate(() => {
        const said = [...document.querySelectorAll("[aria-label],[placeholder],[data-tip]")].map(
          (e) =>
            [
              e.getAttribute("aria-label"),
              e.getAttribute("placeholder"),
              e.getAttribute("data-tip"),
            ]
              .filter((w) => w !== null)
              .join(" "),
        );
        return [document.body.innerText, ...said]
          .flatMap((text) => text.split("\n"))
          .filter((line) => /\barea\b/iu.test(line));
      });
    const at = (path: string) => `${world.origin}/s/${tree.id}${path}`;
    const pictures = async (what: string) => {
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 });
        await picture(page, `words-${what}-${String(width)}.png`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    };
    await open(page, world, "/today");
    for (const path of [
      "/today",
      "/inbox",
      "/open",
      `/project/${tree.home.id}`,
      `/project/${tree.home.id}/library`,
      `/project/${tree.worktop.id}`,
      `/task/${tree.measure.ref}`,
    ]) {
      await page.goto(at(path));
      await expect(main(page)).not.toBeEmpty({ timeout: SLOW_MS });
      await expect(menu(page).getByRole("link", { name: /^Home, / })).toBeVisible();
      expect(await areaWords(), path).toEqual([]);
    }
    await expect(
      taskWindow(page, tree.measure.ref).getByRole("button", { name: /^Project, .* › Worktop$/u }),
    ).toBeVisible();
    await page.goto(at(`/project/${tree.home.id}/library`));
    // Build while it has no pages, Tidy once it has some.
    await expect(main(page)).toContainText(
      /Add a task for an agent to (?:build|tidy) this library/u,
      {
        timeout: SLOW_MS,
      },
    );
    await pictures("library");

    await adding(page).fill("Oil the hinges #ho");
    await expect(page.getByRole("group", { name: "Projects" })).toBeVisible();
    expect(await areaWords()).toEqual([]);
    await adding(page).fill("");

    // A project under an archived one: its line names the project it is in.
    const { as_of: base } = (await world.op(tree.id, "group.manage", { action: "list" })) as {
      as_of: string;
    };
    await world.op(tree.id, "group.manage", { action: "archive", path: tree.writing.id, base });
    await page.goto(at(`/project/${tree.essays.id}`));
    await expect(page.locator('[data-part="archived-line"]')).toContainText(
      "Archived with the project it is in, Writing.",
      { timeout: SLOW_MS },
    );
    await pictures("archived");
    expect(await areaWords()).toEqual([]);
  });
});

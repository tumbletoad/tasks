// The tree's New project window and the card's place picker, held as today's tests hold today's:
// a project from a folder with its facts and its Undo, by keyboard alone, a name already there, a
// slow answer, the picture's masks, a folder another project has, a place archived meanwhile; in
// the picker a typo, the highlighted choice, a slow answer, and a filing made elsewhere while a
// project is made. Made-up text only.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { answerOf, pathOf, picture, pictures, signIn, stopClock, taskWindow } from "./page.ts";
import type { TreeSpace } from "./tree.ts";
import { SLOW_MS, type SpaceInfo, type World } from "./world.ts";

type Tree = TreeSpace & SpaceInfo;

const menu = (page: Page) => page.getByRole("navigation", { name: "Views and projects" });
const main = (page: Page) => page.getByRole("main");
const crumbs = (page: Page) => page.locator('[data-part="crumbs"]');
const toast = (page: Page) => page.locator('[data-part="toast-text"]');
const thing = (page: Page) => page.locator('[data-part="toast-thing"]');
const toastAction = (page: Page) => page.locator('[data-part="toast-action"]');
const dialog = (page: Page) => page.getByRole("dialog", { name: "New project" });
const folderField = (scope: Page | Locator) => scope.getByRole("combobox", { name: "Folder" });
const chooseFolder = (page: Page) =>
  dialog(page).getByRole("button", { name: "Choose folder (optional)" });
const nameField = (page: Page) => dialog(page).getByRole("textbox", { name: "Name" });
const newProject = (page: Page) =>
  menu(page).getByRole("button", { name: "New project", exact: true });
const card = (page: Page, ref: string) => taskWindow(page, ref);
/** The reference that ends a task window's path: it moves the task to another project. */
const move = (page: Page, ref: string) => card(page, ref).locator('[data-part="area"]');
const places = (page: Page) => page.getByRole("listbox", { name: "Project" }).getByRole("option");
const link = (page: Page, name: string) =>
  menu(page).getByRole("link", { name: new RegExp(`^${name}(?:,|$)`, "u") });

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

/** A scratch folder of this test, removed by its full name at the end. */
function scratch(): { root: string; done: () => void } {
  const root = mkdtempSync(join(tmpdir(), "ttasks-e2e-tree-dialogs-"));
  return {
    root,
    done: () => {
      rmSync(root, { recursive: true, force: true, maxRetries: 60, retryDelay: 250 });
    },
  };
}

/** The base a write of the tree space goes from: the list's read. */
async function baseOf(world: World): Promise<string> {
  const listed = (await world.op(treeOf(world).id, "group.manage", { action: "list" })) as {
    as_of: string;
  };
  return listed.as_of;
}

/** Pictures of the page as it stands, at 1,440 and 390 px. */
async function both(page: Page, name: string): Promise<void> {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
    await picture(page, `${name}-${String(width)}.png`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

/**
 * Holds every reply of group.manage until `release`: each request reaches the service and is
 * decided, and only its answer is late, as on a slow disk. `release` returns once every request
 * the hold took, also one taken after the gate opened, has its answer, and the hold is gone.
 */
async function holdReplies(
  page: Page,
): Promise<{ count: () => number; release: () => Promise<void> }> {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  let taken = 0;
  await page.route("**/api/v1/op/group.manage", async (route) => {
    taken += 1;
    try {
      const response = await answerOf(route);
      await gate;
      await route.fulfill({ response });
    } catch (error) {
      // A page that went away takes no answer; anything else is the test's to see.
      if (!page.isClosed()) throw error;
    }
  });
  return {
    count: () => taken,
    release: async () => {
      open();
      // Waits for the handlers still running, then lets every later request through.
      await page.unrouteAll({ behavior: "wait" });
    },
  };
}

/** Opens a task's card on its own address. */
async function cardOf(page: Page, world: World, ref: string): Promise<void> {
  await page.goto(`${world.origin}/s/${treeOf(world).id}/task/${ref}`);
  await expect(move(page, ref)).toBeVisible({ timeout: SLOW_MS });
}

test.describe("[S2.tree.web.dialogs] the tree's New project and place picker, as today's are held", () => {
  test("a project from a folder: its facts and its name, it opens, and Undo takes it back and Redo brings it again", async ({
    page,
    tree: world,
  }) => {
    const temp = scratch();
    try {
      const folder = join(temp.root, "Herb bed");
      mkdirSync(folder);
      await open(page, world, "/today");
      await newProject(page).click();
      await chooseFolder(page).click();
      await folderField(dialog(page)).fill(folder);
      await expect(dialog(page).locator('[data-part="folder-facts"]')).toHaveText(
        "The folder Herb bed.",
      );
      await expect(nameField(page)).toHaveValue("Herb bed");
      await dialog(page).getByRole("button", { name: "Add project" }).click();
      await expect(crumbs(page).getByRole("listitem")).toHaveText(["Herb bed"], {
        timeout: SLOW_MS,
      });
      await expect(toast(page)).toHaveText("Project Herb bed added");
      await toastAction(page).click();
      await expect(toast(page)).toHaveText("Undone");
      await expect(link(page, "Herb bed")).toHaveCount(0, { timeout: SLOW_MS });
      await toastAction(page).filter({ hasText: "Redo" }).click();
      await expect(toast(page)).toHaveText("Redone");
      await expect(link(page, "Herb bed")).toBeVisible({ timeout: SLOW_MS });
    } finally {
      temp.done();
    }
  });

  test("a new project's folder shows on its screen, at the top and deep, on arrival and after a reload", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const temp = scratch();
    try {
      const line = page.getByRole("main").locator('[data-part="place"]');
      const shows = async (name: string) => {
        await expect(line).toHaveAttribute("data-state", "here", { timeout: SLOW_MS });
        await expect(line).toContainText(name);
      };
      await open(page, world, "/today");
      for (const [name, place, trail] of [
        ["Potting bench", undefined, ["Potting bench"]],
        ["Spice rack", tree.kitchen, ["Home", "Renovation", "Kitchen", "Spice rack"]],
      ] as const) {
        const folder = join(temp.root, name);
        mkdirSync(folder);
        if (place === undefined) await newProject(page).click();
        else {
          await page.goto(`${world.origin}/s/${tree.id}/project/${place.id}`);
          await main(page)
            .getByRole("button", { name: `New project in ${place.title}` })
            .click();
        }
        await chooseFolder(page).click();
        await folderField(dialog(page)).fill(folder);
        await expect(nameField(page)).toHaveValue(name);
        await dialog(page).getByRole("button", { name: "Add project" }).click();
        await expect(crumbs(page).getByRole("listitem")).toHaveText([...trail], {
          timeout: SLOW_MS,
        });
        await shows(name);
        await page.reload();
        await shows(name);
      }
    } finally {
      temp.done();
    }
  });

  test("by keyboard alone: a folder found by its parent, opened with the arrow keys, added with Enter, and Ctrl+Z takes it back", async ({
    page,
    tree: world,
  }) => {
    const temp = scratch();
    try {
      mkdirSync(join(temp.root, "Cold frame"));
      await open(page, world, "/today");
      await newProject(page).focus();
      await page.keyboard.press("Enter");
      await expect(nameField(page)).toBeFocused();
      const choose = chooseFolder(page);
      for (let i = 0; i < 6 && !(await choose.evaluate((e) => e === document.activeElement)); i++) {
        await page.keyboard.press("Tab");
      }
      await page.keyboard.press("Enter");
      const field = folderField(dialog(page));
      await expect(field).toBeFocused();
      const sep = process.platform === "win32" ? "\\" : "/";
      await page.keyboard.type(`${temp.root}${sep}`);
      const option = dialog(page).getByRole("option", { name: "Cold frame" });
      await expect(option).toBeVisible();
      await page.keyboard.press("ArrowDown");
      await expect(option).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Enter");
      await expect(field).toHaveValue(/Cold frame[\\/]$/u);
      await page.keyboard.press("Enter");
      await expect(crumbs(page).getByRole("listitem")).toHaveText(["Cold frame"], {
        timeout: SLOW_MS,
      });
      await page.locator("body").press("ControlOrMeta+z");
      await expect(link(page, "Cold frame")).toHaveCount(0, { timeout: SLOW_MS });
    } finally {
      temp.done();
    }
  });

  test("opened with Enter, from the side menu and from the narrow drawer, the window takes the first letters typed in its Name", async ({
    page,
    tree: world,
  }) => {
    await open(page, world, "/today");
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
      if (width === 390) await page.getByRole("button", { name: "Menu" }).click();
      const entry = page
        .getByRole(width === 390 ? "dialog" : "navigation", { name: "Views and projects" })
        .getByRole("button", { name: "New project", exact: true });
      await entry.focus();
      await page.keyboard.press("Enter");
      await page.keyboard.type("Seed trays");
      await expect(nameField(page)).toHaveValue("Seed trays");
      await picture(page, `dialogs-typed-${String(width)}.png`);
      // Discarded, so the next window starts empty: Escape alone keeps the name for it.
      await dialog(page).locator('[data-part="new-project-discard"]').click();
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toHaveCount(0);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("what is typed is kept through Escape and a reload, Discard lets it go with an Undo, and Add project leaves the next window empty", async ({
    page,
    tree: world,
  }) => {
    const temp = scratch();
    try {
      const folder = join(temp.root, "Cold frame");
      mkdirSync(folder);
      await open(page, world, "/today");
      await newProject(page).click();
      await nameField(page).fill("Cold frame by the shed");
      await chooseFolder(page).click();
      await folderField(dialog(page)).fill(folder);
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toHaveCount(0);

      // Closed and opened again, then after a reload: the name and the folder are there.
      for (const again of [false, true]) {
        if (again) await page.reload();
        await newProject(page).click();
        await expect(nameField(page)).toHaveValue("Cold frame by the shed");
        await expect(nameField(page)).toBeFocused();
        await expect(folderField(dialog(page))).toHaveValue(folder);
        if (!again) await page.keyboard.press("Escape");
      }

      await dialog(page).locator('[data-part="new-project-discard"]').click();
      await expect(nameField(page)).toHaveValue("");
      await expect(folderField(dialog(page))).toHaveValue("");
      await expect(toast(page)).toHaveText("The new project's name and folder were discarded.");
      await toastAction(page).click();
      await expect(nameField(page)).toHaveValue("Cold frame by the shed");
      await expect(folderField(dialog(page))).toHaveValue(folder);

      await dialog(page).getByRole("button", { name: "Add project" }).click();
      await expect(crumbs(page).getByRole("listitem")).toHaveText(["Cold frame by the shed"], {
        timeout: SLOW_MS,
      });
      await newProject(page).click();
      await expect(nameField(page)).toHaveValue("");
      await expect(dialog(page).locator('[data-part="choose-folder"]')).toBeVisible();
    } finally {
      temp.done();
    }
  });

  test("a press on Add project that the folder's facts arrive during still adds the project, also when another project has the folder", async ({
    page,
    tree: world,
  }) => {
    const temp = scratch();
    try {
      const folder = join(temp.root, "Seed shed");
      mkdirSync(folder);
      // The second project has the first one's folder, which its facts name too.
      const cases = [
        { name: undefined, facts: "The folder Seed shed.", added: "Seed shed" },
        {
          name: "Bulb crates",
          facts: "The folder Seed shed. Also the folder of Seed shed.",
          added: "Bulb crates",
        },
      ];
      for (const { name, facts, added } of cases) {
        await open(page, world, "/today");
        await newProject(page).click();
        if (name !== undefined) await nameField(page).fill(name);
        await chooseFolder(page).click();
        const url = "**/api/v1/machine/folders";
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        const held: Promise<void>[] = [];
        await page.route(url, (route) => {
          held.push(gate.then(() => route.continue()));
        });
        await folderField(dialog(page)).fill(folder);
        await expect.poll(() => held.length).toBeGreaterThan(0);
        // The button goes down before the folder is read and comes up after its facts are shown.
        const add = await dialog(page).getByRole("button", { name: "Add project" }).boundingBox();
        if (add === null) throw new Error("Add project is not shown");
        await page.mouse.move(add.x + add.width / 2, add.y + add.height / 2);
        await page.mouse.down();
        release();
        await Promise.all(held);
        await page.unroute(url);
        await expect(dialog(page).locator('[data-part="folder-facts"]')).toHaveText(facts);
        await page.mouse.up();
        await expect(crumbs(page).getByRole("listitem")).toHaveText([added], {
          timeout: SLOW_MS,
        });
      }
    } finally {
      temp.done();
    }
  });

  test("a name already there opens that project and says so", async ({ page, tree: world }) => {
    await open(page, world, "/today");
    await newProject(page).click();
    await nameField(page).fill("Writing");
    await dialog(page).getByRole("button", { name: "Add project" }).click();
    await expect(toast(page)).toHaveText("Writing is there already: here it is.", {
      timeout: SLOW_MS,
    });
    await expect(crumbs(page).getByRole("listitem")).toHaveText(["Writing"]);
    await expect(link(page, "Writing")).toHaveCount(1);
    await both(page, "dialogs-exists");
  });

  test("held past the page's own wait, the window says nothing failed, keeps what was typed, and the project is added once when the answer comes", async ({
    page,
    tree: world,
  }) => {
    await page.clock.install();
    await open(page, world, "/today");
    await newProject(page).click();
    await nameField(page).fill("Rain barrel");
    const url = "**/api/v1/op/group.manage";
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held: Promise<void>[] = [];
    await page.route(url, (route) => {
      held.push(gate.then(() => route.continue()));
    });
    await dialog(page).getByRole("button", { name: "Add project" }).click();
    await expect(dialog(page).locator("form")).toHaveAttribute("aria-busy", "true");
    await page.clock.runFor(30_000);
    await expect(dialog(page).locator("form")).toHaveAttribute("aria-busy", "true");
    await expect(dialog(page).getByRole("alert")).toHaveCount(0);
    await expect(nameField(page)).toHaveValue("Rain barrel");
    release();
    await Promise.all(held);
    await page.unroute(url);
    await page.clock.runFor(1_000);
    await page.clock.resume();
    await expect(crumbs(page).getByRole("listitem")).toHaveText(["Rain barrel"], {
      timeout: SLOW_MS,
    });
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(link(page, "Rain barrel")).toHaveCount(1);
  });

  test("held past the page's own wait, a name already there still opens that project and says so", async ({
    page,
    tree: world,
  }) => {
    await page.clock.install();
    await open(page, world, "/today");
    await newProject(page).click();
    await nameField(page).fill("Writing");
    // Every send reaches the service and is decided at once; its reply is held past the page's wait.
    const held = await holdReplies(page);
    await dialog(page).getByRole("button", { name: "Add project" }).click();
    await expect.poll(() => held.count()).toBeGreaterThan(0);
    await page.clock.runFor(30_000);
    // The first send and the one sent again after the page's wait: neither has answered yet.
    await expect.poll(() => held.count()).toBeGreaterThanOrEqual(2);
    await held.release();
    await page.clock.runFor(1_000);
    await page.clock.resume();
    await expect(toast(page)).toHaveText("Writing is there already: here it is.", {
      timeout: SLOW_MS,
    });
    await expect(crumbs(page).getByRole("listitem")).toHaveText(["Writing"]);
    await expect(link(page, "Writing")).toHaveCount(1);
  });

  test("a picture of the open New project window has its folder field and list masked, and the rest shown", async ({
    page,
    tree: world,
  }) => {
    test.skip(!pictures(), "this browser takes no pictures");
    await open(page, world, "/today");
    await newProject(page).click();
    await chooseFolder(page).click();
    await expect(dialog(page).getByRole("option", { name: "Home (~)" })).toBeVisible({
      timeout: SLOW_MS,
    });
    const centre = async (part: Locator) => {
      const box = await part.boundingBox();
      if (box === null) throw new Error("the part is not shown");
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const points = {
      list: await centre(dialog(page).locator('[data-part="folder-browser"]')),
      field: await centre(folderField(dialog(page))),
      heading: await centre(dialog(page).getByRole("heading", { name: "New project" })),
    };
    await picture(page, "tree-masked.png");
    const png = readFileSync(test.info().outputPath("tree-masked.png")).toString("base64");
    // The picture is read back in a page of its own, without the product's CSP.
    const reader = await page.context().newPage();
    const colours = await reader.evaluate(
      async ({ png, points, scale }) => {
        const image = new Image();
        image.src = `data:image/png;base64,${png}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d");
        if (context === null) throw new Error("no canvas");
        context.drawImage(image, 0, 0);
        return Object.fromEntries(
          Object.entries(points).map(([name, p]) => {
            const [r, g, b] = context.getImageData(p.x * scale, p.y * scale, 1, 1).data;
            return [name, [r, g, b]];
          }),
        );
      },
      { png, points, scale: await page.evaluate(() => devicePixelRatio) },
    );
    await reader.close();
    // Playwright paints a mask in magenta.
    const masked = [255, 0, 255];
    expect(colours["list"]).toEqual(masked);
    expect(colours["field"]).toEqual(masked);
    expect(colours["heading"]).not.toEqual(masked);
  });

  test("a folder that is another project's: the window says whose it also is, and the project is added on it", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const temp = scratch();
    try {
      const folder = join(temp.root, "Quarterly");
      mkdirSync(folder);
      await world.op(tree.id, "group.manage", {
        action: "set_folder",
        path: tree.writing.id,
        folder,
        base: await baseOf(world),
      });
      await open(page, world, "/today");
      await newProject(page).click();
      await chooseFolder(page).click();
      await folderField(dialog(page)).fill(folder);
      await expect(dialog(page).locator('[data-part="folder-facts"]')).toHaveText(
        "The folder Quarterly. Also the folder of Writing.",
      );
      await nameField(page).fill("Notebook");
      await dialog(page).getByRole("button", { name: "Add project" }).click();
      await expect(crumbs(page).getByRole("listitem")).toHaveText(["Notebook"], {
        timeout: SLOW_MS,
      });
      await expect(toast(page)).toHaveText(/^Project Notebook added/u);
      const listed = (await world.op(tree.id, "group.manage", { action: "list" })) as {
        projects: { path: string; folder?: string }[];
      };
      const folders = listed.projects.filter((p) => p.folder?.endsWith(basename(folder)));
      expect(folders.map((p) => p.path).sort()).toEqual(["Notebook", "Writing"]);
    } finally {
      temp.done();
    }
  });

  test("a project whose place is archived while the window is open says where it went and offers its Unarchive", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await open(page, world, `/project/${tree.essays.id}`);
    await main(page).getByRole("button", { name: "New project in Essays" }).click();
    await nameField(page).fill("Letters");
    await world.op(tree.id, "group.manage", {
      action: "archive",
      path: tree.essays.id,
      base: await baseOf(world),
    });
    await dialog(page).getByRole("button", { name: "Add project" }).click();
    await expect(toast(page)).toHaveText("Project Letters added in Essays, which is archived", {
      timeout: SLOW_MS,
    });
    await expect(crumbs(page).getByRole("listitem")).toHaveText(["Writing", "Essays", "Letters"]);
    await both(page, "dialogs-archived");
    await toastAction(page).filter({ hasText: "Unarchive Essays" }).click();
    await expect(page.locator('[data-part="archived-line"]')).toHaveCount(0, { timeout: SLOW_MS });
  });

  test("the card's picker: a typo takes the live project it is close to, never an archived one; a new name close to one is two Downs away, the first staying on the match; Enter makes it and files the task, and Ctrl+Z takes back the filing, then the project", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await world.op(tree.id, "group.manage", { action: "create", path: "Seedlings" });
    await open(page, world, "/today");
    const field = page.getByRole("searchbox", { name: "Find a project" });

    // A typo: the project it is close to comes first and Enter takes it; a new one is only offered.
    await cardOf(page, world, tree.insurance.ref);
    await move(page, tree.insurance.ref).click();
    await expect(field).toBeFocused();
    await page.keyboard.type("Sedlings");
    await expect(places(page).first()).toHaveText("Seedlings");
    await expect(page.locator('[data-part="new-area"]')).toHaveText("New project “Sedlings”");
    await expect(places(page).first()).toHaveAttribute("data-focused", "true");
    await page.keyboard.press("Enter");
    await expect(pathOf(card(page, tree.insurance.ref))).toHaveText(["Seedlings"], {
      timeout: SLOW_MS,
    });

    // The same typo once Seedlings is archived: it comes last, marked, and Enter makes the one typed.
    await world.op(tree.id, "group.manage", {
      action: "archive",
      path: "Seedlings",
      base: await baseOf(world),
    });
    await cardOf(page, world, tree.electrician.ref);
    await expect(link(page, "Seedlings")).toHaveCount(0, { timeout: SLOW_MS });
    await move(page, tree.electrician.ref).click();
    await page.keyboard.type("Sedlings");
    await expect(places(page).first()).toHaveText("New project “Sedlings”");
    await expect(places(page).last()).toHaveAccessibleName("Seedlings");
    await expect(places(page).last()).toHaveAccessibleDescription("archived");
    await page.keyboard.press("Enter");
    await expect(pathOf(card(page, tree.electrician.ref))).toHaveText(["Sedlings"], {
      timeout: SLOW_MS,
    });

    // A new name close to a live one: that one first, and the first Down stays on it; the new one
    // is the second Down away, and Enter makes it.
    await cardOf(page, world, tree.handles.ref);
    await move(page, tree.handles.ref).click();
    await page.keyboard.type("Sedling");
    await expect(places(page).first()).toHaveText("Sedlings");
    await expect(places(page).nth(1)).toHaveText("New project “Sedling”");
    await page.keyboard.press("ArrowDown");
    await expect(places(page).first()).toHaveAttribute("data-focused", "true");
    await page.keyboard.press("ArrowDown");
    await expect(places(page).nth(1)).toHaveAttribute("data-focused", "true");
    await page.keyboard.press("Enter");
    await expect(pathOf(card(page, tree.handles.ref))).toHaveText(["Sedling"], {
      timeout: SLOW_MS,
    });
    await expect(link(page, "Sedling")).toBeVisible();

    // A project made by mistake has no other way back here: Ctrl+Z takes back the filing, then it.
    await expect(toastAction(page)).toHaveText("Undo");
    await page.locator("main").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(toast(page)).toHaveText("Put back the project");
    await expect(thing(page)).toHaveText(tree.handles.title);
    await expect(pathOf(card(page, tree.handles.ref))).toHaveText(
      ["Home", "Renovation", "Kitchen"],
      {
        timeout: SLOW_MS,
      },
    );
    await page.keyboard.press("ControlOrMeta+z");
    await expect(link(page, "Sedling")).toHaveCount(0, { timeout: SLOW_MS });
  });

  test("the card's picker takes a filed task back to No project: offered first, found by its name and never offered as a new project, and it holds after a reload", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const ref = tree.quote.ref;
    await open(page, world, "/today");
    await cardOf(page, world, ref);
    await expect(pathOf(card(page, ref))).toHaveText(["Home", "Renovation", "Kitchen", "Worktop"]);
    await move(page, ref).click();
    await expect(places(page).first()).toHaveText("No project");
    await page.keyboard.type("no project");
    await expect(places(page)).toHaveText(["No project"]);
    await both(page, "picker-no-project");
    const saved = page.waitForResponse(
      (response) => response.url().endsWith("/api/v1/op/task.update") && response.ok(),
      { timeout: SLOW_MS },
    );
    await page.keyboard.press("Enter");
    await expect(pathOf(card(page, ref))).toHaveCount(0);
    await saved;
    await page.reload();
    // The path is read once the window is drawn again: before that it has no links either.
    await expect(move(page, ref)).toBeVisible({ timeout: SLOW_MS });
    await expect(pathOf(card(page, ref))).toHaveCount(0);
    await move(page, ref).click();
    await expect(places(page).first()).toHaveAttribute("data-current", "true");
  });

  test("the window's path names each level of a task's place, top first, each a link to its project, and ends with the task's reference, whole, at 1,440, 390 and 320 px", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await open(page, world, "/today");
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
      await cardOf(page, world, tree.measure.ref);
      const path = pathOf(card(page, tree.measure.ref));
      await expect(path).toHaveText(["Home", "Renovation", "Kitchen", "Worktop"]);
      await expect(path.last()).toHaveAttribute("href", /\/project\//u);
      await expect(move(page, tree.measure.ref)).toHaveText(tree.measure.ref);
      // The reference and its arrow show whole, inside the header's path where a person sees it;
      // the names give way first.
      const seen = await move(page, tree.measure.ref).evaluate((button) => {
        const box = button.getBoundingClientRect();
        const shown = button.closest('[data-part="window-path"]')?.getBoundingClientRect();
        const arrow = button.querySelector("svg")?.getBoundingClientRect();
        return (
          shown !== undefined &&
          arrow !== undefined &&
          box.left >= shown.left - 1 &&
          box.right <= shown.right + 1 &&
          arrow.right <= box.right + 1 &&
          button.scrollWidth <= button.clientWidth + 1
        );
      });
      expect(seen, `the reference whole at ${String(width)} px`).toBe(true);
      await picture(page, `place-path-${String(width)}.png`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("Enter takes the highlighted choice when the Downs follow the last letter at once", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    // The new name minus its last letter is not close to the existing one.
    const existing = "Sapplings";
    const garden = "Sapling";
    await world.op(tree.id, "group.manage", { action: "create", path: existing });
    const sent: unknown[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/v1/op/group.manage")) sent.push(request.postDataJSON());
    });
    // React Aria publishes the option reached by typing up to 500 ms later; the page's clock
    // decides when, so the keys below always fall inside that wait.
    await page.clock.install();
    await open(page, world, "/today");
    await cardOf(page, world, tree.rivers.ref);
    await move(page, tree.rivers.ref).click();
    await expect(page.getByRole("searchbox", { name: "Find a project" })).toBeFocused();
    await stopClock(page);
    await page.keyboard.type(garden.slice(0, -1));
    await page.clock.runFor(1_000);
    await expect(places(page).first()).toHaveText(`New project “${garden.slice(0, -1)}”`);
    await expect(places(page).first()).toHaveAttribute("data-focused", "true");
    await page.keyboard.type(garden.slice(-1));
    await expect(places(page).first()).toHaveText(existing);
    // The first Down stays on the match; the second goes on to the new one.
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(places(page).nth(1)).toHaveText(`New project “${garden}”`);
    await expect(places(page).nth(1)).toHaveAttribute("data-focused", "true");
    await expect(page.locator('[role="option"][data-focused="true"]')).toHaveCount(1);
    await page.keyboard.press("Enter");
    await page.clock.resume();
    await expect(pathOf(card(page, tree.rivers.ref))).toHaveText([garden], {
      timeout: SLOW_MS,
    });
    expect(sent).toEqual([expect.objectContaining({ action: "create", path: garden })]);
  });

  test("held past the page's own wait, the card's picker still files the task into the project it made", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await page.clock.install();
    await open(page, world, "/today");
    await cardOf(page, world, tree.insurance.ref);
    await move(page, tree.insurance.ref).click();
    await expect(page.getByRole("searchbox", { name: "Find a project" })).toBeFocused();
    await page.keyboard.type("Greenhouse");
    await expect(places(page).first()).toHaveText("New project “Greenhouse”");
    const held = await holdReplies(page);
    await stopClock(page);
    await page.keyboard.press("Enter");
    await expect.poll(() => held.count()).toBeGreaterThan(0);
    await page.clock.runFor(30_000);
    // The first send and the one sent again after the page's wait: neither has answered yet.
    await expect.poll(() => held.count()).toBeGreaterThanOrEqual(2);
    await held.release();
    await page.clock.runFor(1_000);
    await page.clock.resume();
    await expect(pathOf(card(page, tree.insurance.ref))).toHaveText(["Greenhouse"], {
      timeout: SLOW_MS,
    });
    await expect(link(page, "Greenhouse")).toHaveCount(1);
  });

  test("a filing made elsewhere while the project is being made stays: the project is added, the task is not moved, and the toast says both", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await world.op(tree.id, "group.manage", { action: "create", path: "Shed" });
    // The project's creation waits until an agent has filed the task elsewhere. The page's clock
    // stands still meanwhile: the page gives up on a request held for a few seconds.
    await page.clock.install();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let asked!: () => void;
    const sent = new Promise<void>((resolve) => {
      asked = resolve;
    });
    await open(page, world, "/today");
    await page.route("**/api/v1/op/group.manage", async (route) => {
      asked();
      await gate;
      await route.continue();
    });
    await cardOf(page, world, tree.quote.ref);
    await move(page, tree.quote.ref).click();
    await expect(page.getByRole("searchbox", { name: "Find a project" })).toBeFocused();
    await page.keyboard.type("Orchard");
    await stopClock(page);
    await page.keyboard.press("Enter");
    await sent;
    const { as_of } = (await world.op(tree.id, "task.get", { task: tree.quote.ref })) as {
      as_of: string;
    };
    await world.op(
      tree.id,
      "task.update",
      { task: tree.quote.ref, set: { under: "Shed" }, base: as_of },
      "agent",
    );
    release();
    await page.clock.resume();
    await expect(toast(page)).toHaveText(
      /^Project Orchard added, and the task stayed where it was\. .+ changed the project/u,
      { timeout: SLOW_MS },
    );
    await expect(link(page, "Orchard")).toBeVisible();
    await expect(pathOf(card(page, tree.quote.ref))).toHaveText(["Shed"], {
      timeout: SLOW_MS,
    });
  });
});

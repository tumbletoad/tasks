// Folders in the page: a project's folder changed with the folders inside it following, a task's
// own folder set and cleared, and Open refused on its folder with the way on in place. A folder's
// change and its clear are steps of Undo. Scratch folders of this run only.
import { mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { FAKE_INSTANCE } from "./fake-terminal.ts";
import { test } from "./fixture.ts";
import { picture, showsSpace, signIn, violations, watchViolations, taskOn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

const toast = (page: Page) => page.locator('[data-part="toast-text"]');
const toastAction = (page: Page) => page.locator('[data-part="toast-action"]');
const folderField = (scope: Page | Locator) => scope.getByRole("combobox", { name: "Folder" });

/** A scratch folder of this test, removed by its full name at the end. */
function scratch(): { root: string; done: () => void } {
  const root = mkdtempSync(join(tmpdir(), "ttasks-e2e-projects-"));
  return {
    root,
    // A fake agent may still work in a folder for a moment, and Windows keeps a folder in use.
    done: () => {
      rmSync(root, { recursive: true, force: true, maxRetries: 60, retryDelay: 250 });
    },
  };
}

async function signedIn(page: Page, world: World, to: string): Promise<void> {
  await watchViolations(page);
  await signIn(page, world, to);
  await showsSpace(page, world.mira.name);
}

test.describe("[A7.3.12.m5-14.e2e.project-folder] A project's folder changed after a move takes its tasks' folders along", () => {
  test("the pill shows the folder, a press after a move says what followed, the task's folder follows, and No folder in its menu takes the folder away; Ctrl+Z puts it back @one-browser", async ({
    page,
    world,
  }) => {
    const temp = scratch();
    try {
      const browser = test.info().project.name;
      const old = join(temp.root, "one", `billing-${browser}`);
      mkdirSync(join(old, "invoices"), { recursive: true });
      const project = `Billing ${browser}`;
      await world.op(world.mira.id, "folder.manage", {
        action: "add_project",
        folder: old,
        under: "Lumen",
        project,
      });
      const added = (await world.op(world.mira.id, "task.add", {
        tasks: [{ title: `Send the invoices (${browser})`, folder: join(old, "invoices") }],
      })) as { tasks: readonly { ref: string }[] };
      const ref = added.tasks[0]?.ref ?? "";

      await signedIn(page, world, `/s/${world.mira.id}/today`);
      await page.getByRole("link", { name: project }).click();
      const line = page.getByRole("main").locator('[data-part="place"]');
      await expect(line).toHaveAttribute("data-state", "here");
      await expect(line).toContainText(`billing-${browser}`);

      // The folder is moved in the file manager, then given to the project here.
      const moved = join(temp.root, "two", `billing-${browser}`);
      mkdirSync(join(temp.root, "two"));
      renameSync(old, moved);
      await line.click();
      const dialog = page.getByRole("dialog", { name: `Folder for ${project}` });
      await folderField(dialog).fill(moved);
      await expect(dialog.locator('[data-part="folder-facts"]')).toHaveText(
        `The folder billing-${browser}.`,
      );
      await dialog.getByRole("button", { name: "Use this folder" }).click();
      await expect(toast(page)).toContainText("1 folder inside the old one moved along");
      await expect(line).toContainText(join("two", `billing-${browser}`));
      const row = taskOn(page, ref);
      await row.locator('[data-part="title"]').click();
      const place = row.locator('[data-part="place"]');
      await expect(place).toContainText(join("two", `billing-${browser}`, "invoices"));
      await expect(toastAction(page)).toHaveText("Undo");
      await page.keyboard.press("Escape");
      await expect(row.locator('[data-part="window-title"]')).toHaveCount(0);

      // No folder in the pill's menu: the folder goes, and Ctrl+Z puts it back.
      await line.click({ button: "right" });
      await page.getByRole("menuitem", { name: "No folder" }).click();
      await expect(toast(page)).toHaveText("Folder cleared");
      await expect(toastAction(page)).toHaveText("Undo");
      await expect(line).toHaveAttribute("data-state", "none");
      await picture(page, "folder-cleared-undo-1440.png");
      await page.setViewportSize({ width: 390, height: 844 });
      await picture(page, "folder-cleared-undo-390.png");
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.locator("body").press("ControlOrMeta+z");
      await expect(line).toHaveAttribute("data-state", "here", { timeout: SLOW_MS });
      await expect(line).toContainText(join("two", `billing-${browser}`));
      expect(await violations(page)).toEqual([]);
    } finally {
      temp.done();
    }
  });
});

test.describe("[A7.3.12.m5-14.e2e.task-folder] A task's own folder set and cleared from its folder chip", () => {
  test("a press on the pill sets it and No folder takes it away, from the pill's menu or its window, each with Undo", async ({
    page,
    world,
  }) => {
    const temp = scratch();
    try {
      const browser = test.info().project.name;
      const folder = join(temp.root, `notes-${browser}`);
      mkdirSync(folder);
      const added = (await world.op(world.mira.id, "task.add", {
        tasks: [{ title: `Write up the notes (${browser})`, inbox: true }],
      })) as { tasks: readonly { ref: string }[] };
      const ref = added.tasks[0]?.ref ?? "";
      await signedIn(page, world, `/s/${world.mira.id}/inbox`);
      const row = taskOn(page, ref);
      await row.locator('[data-part="title"]').click();
      const place = row.locator('[data-part="place"]');
      await expect(place).toHaveAttribute("data-state", "work_folder");
      await place.click();
      const dialog = page.getByRole("dialog", { name: `Folder for ${ref}` });
      // Without a folder of its own there is none to clear.
      await expect(dialog.getByRole("button", { name: "No folder" })).toHaveCount(0);
      await folderField(dialog).fill(folder);
      await dialog.getByRole("button", { name: "Use this folder" }).click();
      await expect(place).toHaveAttribute("data-state", "here", { timeout: SLOW_MS });
      await expect(place).toContainText(`notes-${browser}`);
      await expect(toast(page)).toContainText(`Folder set to`);
      await expect(toastAction(page)).toHaveText("Undo");

      // Its menu, by the keys too, offers the path, the folder and none.
      await place.focus();
      await page.keyboard.press("Shift+F10");
      await expect(page.getByRole("menuitem")).toHaveText([
        "Copy path",
        "Open folder",
        "No folder",
      ]);
      await page.getByRole("menuitem", { name: "No folder" }).click();
      await expect(toast(page)).toHaveText("Folder cleared");
      await expect(toastAction(page)).toHaveText("Undo");
      await expect(place).toHaveAttribute("data-state", "work_folder", { timeout: SLOW_MS });
      await place.click();
      await folderField(dialog).fill(folder);
      await dialog.getByRole("button", { name: "Use this folder" }).click();
      await expect(place).toHaveAttribute("data-state", "here", { timeout: SLOW_MS });
      await expect(place).toContainText(`notes-${browser}`);
      // The folder window clears it too, but not a folder set elsewhere while it was open: it says
      // so and shows that folder, and No folder again clears it.
      await place.click();
      const later = join(temp.root, `later-${browser}`);
      mkdirSync(later);
      const { as_of: base } = (await world.op(world.mira.id, "task.get", { task: ref })) as {
        as_of: string;
      };
      await world.op(world.mira.id, "folder.manage", {
        action: "set",
        task: ref,
        folder: later,
        base,
      });
      await expect(place).toContainText(`later-${browser}`, { timeout: SLOW_MS });
      await expect(folderField(dialog)).toHaveValue(folder);
      await dialog.getByRole("button", { name: "No folder" }).click();
      await expect(dialog.getByRole("alert")).toContainText("changed elsewhere", {
        timeout: SLOW_MS,
      });
      await expect(folderField(dialog)).toHaveValue(later);
      await expect(place).toHaveAttribute("data-state", "here");
      // What the window says of the folder now shown comes after it, and moves the buttons.
      await expect(dialog.locator('[data-part="folder-facts"]')).toContainText(`later-${browser}`, {
        timeout: SLOW_MS,
      });
      await dialog.getByRole("button", { name: "No folder" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(toast(page)).toHaveText("Folder cleared");
      await expect(place).toHaveAttribute("data-state", "work_folder", { timeout: SLOW_MS });
      expect(await violations(page)).toEqual([]);
    } finally {
      temp.done();
    }
  });
});

test.describe("[A7.3.12.m5-14.e2e.open-refused] Open refused on its folder offers the way on in place", () => {
  test("a folder that is gone: Choose another folder from the toast, then Open opens there; a marker's question: Use this folder or another @one-browser", async ({
    page,
    world,
  }) => {
    const temp = scratch();
    try {
      const browser = test.info().project.name;
      const gone = join(temp.root, `gone-${browser}`);
      const other = join(temp.root, `other-${browser}`);
      mkdirSync(gone);
      mkdirSync(other);
      const added = (await world.op(world.mira.id, "task.add", {
        tasks: [
          { title: `Check the old export (${browser})`, inbox: true },
          { title: `Tag the release (${browser})`, inbox: true },
        ],
      })) as { tasks: readonly { ref: string }[] };
      const first = added.tasks[0]?.ref ?? "";
      const second = added.tasks[1]?.ref ?? "";
      await world.op(world.mira.id, "folder.manage", { action: "set", task: first, folder: gone });
      rmSync(gone, { recursive: true });
      // Every write of the set-up comes before the page opens: a feed frame of one that reached the
      // page after the refused Open would read the detail again, and that read ends the question.
      const checkoutFolder = join(temp.root, `release-${browser}`);
      mkdirSync(checkoutFolder);
      await world.op(world.mira.id, "folder.manage", {
        action: "set",
        task: second,
        folder: checkoutFolder,
      });
      // Setting it marked it; then it is moved aside and another folder made at its path.
      renameSync(checkoutFolder, `${checkoutFolder}-aside`);
      mkdirSync(checkoutFolder);

      await signedIn(page, world, `/s/${world.mira.id}/inbox`);
      const row = taskOn(page, first);
      const before = world.terminal().length;
      await row.locator('[data-part="tile"]').click();
      await expect(toast(page)).toContainText("was not found on this computer");
      expect(world.terminal()).toHaveLength(before);
      await expect(toastAction(page)).toHaveText("Choose another folder");
      await toastAction(page).click();
      const dialog = page.getByRole("dialog", { name: `Folder for ${first}` });
      await folderField(dialog).fill(other);
      await dialog.getByRole("button", { name: "Use this folder" }).click();
      const place = row.locator('[data-part="place"]');
      await expect(place).toContainText(`other-${browser}`, { timeout: SLOW_MS });
      await row
        .locator('[data-part="window-tools"]')
        .getByRole("button", { name: `Open in ${FAKE_INSTANCE.label}` })
        .click();
      await expect.poll(() => world.terminal().length, { timeout: SLOW_MS }).toBe(before + 1);

      // A folder replaced at its path: the window offers to use it, or to choose another.
      await page.keyboard.press("Escape");
      await expect(row.locator('[data-part="window-title"]')).toHaveCount(0);
      const next = taskOn(page, second);
      await next.locator('[data-part="title"]').click();
      await next
        .locator('[data-part="window-tools"]')
        .getByRole("button", { name: `Open in ${FAKE_INSTANCE.label}` })
        .click();
      // The ways on stand right after the folder's chip.
      const nextPlace = next.locator('[data-part="place"]');
      const nextFacts = next.getByRole("group", { name: "Facts" });
      await expect(nextFacts.getByRole("button", { name: "Use this folder" })).toBeVisible({
        timeout: SLOW_MS,
      });
      expect(world.terminal()).toHaveLength(before + 1);
      await nextFacts.getByRole("button", { name: "Choose another folder" }).click();
      const chooser = page.getByRole("dialog", { name: `Folder for ${second}` });
      await folderField(chooser).fill(other);
      await chooser.getByRole("button", { name: "Use this folder" }).click();
      await expect(nextPlace).toContainText(`other-${browser}`, { timeout: SLOW_MS });
      await expect(nextFacts.getByRole("button", { name: "Use this folder" })).toHaveCount(0);
      expect(await violations(page)).toEqual([]);
    } finally {
      temp.done();
    }
  });
});

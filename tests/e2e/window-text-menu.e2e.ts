// A right click in TTasks's window where the page opens no menu of its own: the system's menu with
// what applies there, read from the main process instead of shown. Copy on selected words, Copy link
// and Copy email address on a link, the four edit lines in a field, and nothing where nothing
// applies. A row keeps the page's own menu, and the system's does not open with it.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { openWindow, windowTests, type Window } from "./window.ts";

windowTests();

interface Line {
  readonly label: string;
  readonly enabled: boolean;
  readonly key: string | null;
}

/** Records each menu the window would show, in place of showing it. */
async function recordMenus(app: Window): Promise<void> {
  await app.electron.evaluate(({ Menu }) => {
    const shown: Electron.Menu[] = [];
    Object.assign(globalThis, { shown });
    Menu.prototype.popup = function (this: Electron.Menu) {
      shown.push(this);
    };
  });
}

/** How many menus the window showed so far. */
const shownCount = (app: Window) =>
  app.electron.evaluate(() => (globalThis as unknown as { shown: unknown[] }).shown.length);

/** The lines of the last menu the window showed, without its separators. */
const lastMenu = (app: Window): Promise<Line[]> =>
  app.electron.evaluate(() => {
    const { shown } = globalThis as unknown as { shown: Electron.Menu[] };
    return (shown.at(-1)?.items ?? [])
      .filter((item) => item.type !== "separator")
      .map((item) => ({
        label: item.label,
        enabled: item.enabled,
        key: item.accelerator ?? null,
      }));
  });

/** Chooses `label` in the last menu the window showed. */
const choose = (app: Window, label: string) =>
  app.electron.evaluate((_main, wanted) => {
    const { shown } = globalThis as unknown as { shown: Electron.Menu[] };
    const item = shown.at(-1)?.items.find((line) => line.label === wanted);
    if (item === undefined) throw new Error(`no ${wanted} in the menu`);
    (item.click as () => void)();
  }, label);

/** A right click that is expected to show a menu, and the menu's lines. */
async function menuAt(app: Window, click: () => Promise<void>): Promise<Line[]> {
  const before = await shownCount(app);
  await click();
  await expect.poll(() => shownCount(app)).toBe(before + 1);
  return lastMenu(app);
}

const clipboardText = (app: Window) =>
  app.electron.evaluate(({ clipboard }) => clipboard.readText());

/** Selects the whole text of the paragraph that holds `words`. */
async function selectParagraph(page: Page, words: string): Promise<void> {
  await page
    .getByText(words, { exact: false })
    .first()
    .evaluate((element) => {
      window.getSelection()?.selectAllChildren(element);
    });
}

test("[A2.desktop.text-menu] a right click on selected words, a link or a field opens the system's menu with what applies", async ({
  world,
}) => {
  const added = (await world.op(world.mira.id, "task.add", {
    tasks: [
      {
        title: "Answer the clinic",
        description:
          "The hours are posted in the hall.\n\nMail [Ana](mailto:ana@example.com) or see [the map](https://maps.example/clinic).",
      },
    ],
  })) as { tasks: readonly { ref: string }[] };
  const ref = added.tasks[0]?.ref ?? "";
  const app = await openWindow(world, `/s/${world.mira.id}/task/${ref}`);
  try {
    const { page } = app;
    await recordMenus(app);

    const paragraph = page.getByText("The hours are posted in the hall.");
    await expect(paragraph).toBeVisible();

    // Selected words: Copy, and it copies them.
    await selectParagraph(page, "The hours are posted in the hall.");
    expect(await menuAt(app, () => paragraph.click({ button: "right" }))).toEqual([
      { label: "Copy", enabled: true, key: "CommandOrControl+C" },
    ]);
    await choose(app, "Copy");
    await expect.poll(() => clipboardText(app)).toBe("The hours are posted in the hall.");

    // A web link and a mail link: their address to copy, with Copy too where the click selected
    // the link's words (a Mac selects the word under a right click).
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    const map = await menuAt(app, () =>
      page.getByRole("link", { name: "the map", exact: true }).click({ button: "right" }),
    );
    expect(map[0]?.label).toBe("Copy link");
    await choose(app, "Copy link");
    await expect.poll(() => clipboardText(app)).toBe("https://maps.example/clinic");
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    const mail = await menuAt(app, () =>
      page.getByRole("link", { name: "Ana", exact: true }).click({ button: "right" }),
    );
    expect(mail[0]?.label).toBe("Copy email address");
    await choose(app, "Copy email address");
    await expect.poll(() => clipboardText(app)).toBe("ana@example.com");

    // Nothing selected, off a field and off a link: no menu. The next right click on selected
    // words shows the next menu, so none came between.
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    const before = await shownCount(app);
    await page
      .getByRole("button", { name: "Close", exact: true })
      .first()
      .click({ button: "right" });
    await selectParagraph(page, "The hours are posted in the hall.");
    await paragraph.click({ button: "right" });
    await expect.poll(() => shownCount(app)).toBe(before + 1);
    expect(await lastMenu(app)).toEqual([
      { label: "Copy", enabled: true, key: "CommandOrControl+C" },
    ]);
    await page.getByRole("button", { name: "Close", exact: true }).first().click();
    // With the task closed, a row has the page's own menu, and the system's does not open with it.
    const row = page.getByRole("main").getByRole("listitem").first();
    await expect(row).toBeVisible();
    await row.locator("[data-row-line]").click({ button: "right" });
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");

    // A field: Cut, Copy, Paste and Select All, each with its key, and Cut takes the words out.
    const search = page.getByRole("textbox", { name: "Search", exact: true });
    await search.fill("dentist");
    await search.selectText();
    expect(await menuAt(app, () => search.click({ button: "right" }))).toEqual([
      { label: "Cut", enabled: true, key: "CommandOrControl+X" },
      { label: "Copy", enabled: true, key: "CommandOrControl+C" },
      { label: "Paste", enabled: true, key: "CommandOrControl+V" },
      { label: "Select All", enabled: true, key: "CommandOrControl+A" },
    ]);
    await choose(app, "Cut");
    await expect(search).toHaveValue("");
    await expect.poll(() => clipboardText(app)).toBe("dentist");

    // The empty field: only Paste acts. Its menu is the third since the paragraph's, so none came
    // with the row's.
    expect(await menuAt(app, () => search.click({ button: "right" }))).toEqual([
      { label: "Cut", enabled: false, key: "CommandOrControl+X" },
      { label: "Copy", enabled: false, key: "CommandOrControl+C" },
      { label: "Paste", enabled: true, key: "CommandOrControl+V" },
      { label: "Select All", enabled: false, key: "CommandOrControl+A" },
    ]);
    expect(await shownCount(app)).toBe(before + 3);
  } finally {
    await app.close();
  }
});

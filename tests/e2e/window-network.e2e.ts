// TTasks's window reaches nothing beyond the person's computer by itself: it starts, shows the
// page, and checks the spelling of what a person types, with every request to an address other
// than its service's refused and recorded (window.ts).
import { expect } from "@playwright/test";
import { test } from "./fixture.ts";
import { quickAdd } from "./page.ts";
import { openWindow, windowTests } from "./window.ts";

windowTests();

test("[A2.desktop.network] the window starts and checks the spelling of a typed word without a request beyond its service", async ({
  world,
}) => {
  const app = await openWindow(world, `/s/${world.mira.id}`);
  try {
    const { page } = app;
    // The suggestions of each right click, read from the main process, and no menu shown.
    await app.electron.evaluate(({ BrowserWindow, Menu }) => {
      const suggested: string[][] = [];
      Object.assign(globalThis, { suggested });
      Menu.prototype.popup = () => undefined;
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.on("context-menu", (_event, params) => {
          suggested.push(params.dictionarySuggestions);
        });
      }
    });
    const lastSuggestions = () =>
      app.electron.evaluate(
        () => (globalThis as unknown as { suggested: string[][] }).suggested.at(-1) ?? [],
      );

    const field = await quickAdd(page);
    await field.click();
    const onWord = await field.evaluate((input) => ({
      x: parseFloat(getComputedStyle(input).paddingLeft) + 12,
      y: input.clientHeight / 2,
    }));
    // The spelling check marks the word once its dictionary is ready, which a right click on it
    // then offers to correct. Chromium now and then leaves the first word typed after the window
    // starts unmarked for good, while a word typed anew is marked: so the word is typed anew
    // every few seconds until one is.
    let typed = 0;
    await expect
      .poll(async () => {
        if (Date.now() - typed > 3000) {
          await field.press("ControlOrMeta+a");
          await page.keyboard.type("recieve ");
          typed = Date.now();
        }
        await field.click({ button: "right", position: onWord });
        return { suggestions: await lastSuggestions(), outside: app.outside };
      })
      .toEqual({ suggestions: expect.arrayContaining(["receive"]), outside: [] });
  } finally {
    await app.close();
  }
});

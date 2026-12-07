// Back and Forward in TTasks's window, from the mouse's side buttons: they move between the page's
// own screens, and Back at the first screen stays there, signed in. The test moves with the page's
// keys, which work at every width: on a small screen the side menu is folded away.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { openWindow, windowTests } from "./window.ts";

windowTests();

/** A press of the mouse's Back or Forward button over the page, as a person's mouse sends it. */
async function press(page: Page, button: "back" | "forward"): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  for (const type of ["mousePressed", "mouseReleased"] as const) {
    await cdp.send("Input.dispatchMouseEvent", { type, x: 600, y: 400, button, clickCount: 1 });
  }
  await cdp.detach();
}

test("[A2.desktop.history] Back and Forward stay on the page's own screens, and Back at the first one does nothing", async ({
  world,
}) => {
  const window = await openWindow(world, `/s/${world.mira.id}/today`);
  try {
    const { page } = window;
    const at = (view: string) => `${world.origin}/s/${world.mira.id}/${view}`;
    await expect(page).toHaveURL(at("today"));
    await expect(page.getByRole("main").getByRole("listitem").first()).toBeVisible();
    await page.keyboard.press("g");
    await page.keyboard.press("i");
    await expect(page).toHaveURL(at("inbox"));
    await press(page, "back");
    await expect(page).toHaveURL(at("today"));
    for (let i = 0; i < 3; i += 1) await press(page, "back");
    // Back had nowhere to go: the page and its sign-in stay.
    await expect(page.getByRole("main")).toBeVisible();
    await expect(page).toHaveURL(at("today"));
    await press(page, "forward");
    await expect(page).toHaveURL(at("inbox"));
    await expect(page.getByRole("main")).toBeVisible();
  } finally {
    await window.close();
  }
});

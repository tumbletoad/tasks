// A link in a task, in TTasks's window: a web link and an email address go to the person's default
// app (window.ts records them) however the person activates them, with a click, Enter or a tap on a
// touch screen, and the window stays where it was, alone. An address the system refuses is said on
// the page, with the address to copy.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { openWindow, windowTests } from "./window.ts";
import type { World } from "./world.ts";

windowTests();

async function taskWith(world: World, description: string): Promise<string> {
  const added = (await world.op(world.mira.id, "task.add", {
    tasks: [{ title: "Answer the clinic", description }],
  })) as { tasks: readonly { ref: string }[] };
  return `/s/${world.mira.id}/task/${added.tasks[0]?.ref ?? ""}`;
}

/** A finger's tap on the link's middle, as a touch screen sends it: no mouse press at all. */
async function tap(page: Page, name: string): Promise<void> {
  const box = await page.getByRole("link", { name, exact: true }).boundingBox();
  if (box === null) throw new Error(`no link ${name} to tap`);
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

test("[A2.desktop.links] a web or mail link in a task opens in the default app, clicked, by Enter or tapped", async ({
  world,
}) => {
  const window = await openWindow(
    world,
    await taskWith(
      world,
      "The ticket is [LUM-212](https://tickets.example/LUM-212), mail [Ana](mailto:ana@example.com), the hours are at https://clinic.example/hours, and the map is [here](https://maps.example/clinic).",
    ),
  );
  try {
    const { page } = window;
    await expect(page.getByRole("link", { name: "LUM-212", exact: true })).toBeVisible();
    const before = page.url();
    // The tap comes first, with no click or key before it, which a window that waits for a mouse
    // press or a key would refuse.
    await tap(page, "here");
    await expect.poll(() => window.opened()).toEqual(["https://maps.example/clinic"]);
    await page.getByRole("link", { name: "LUM-212", exact: true }).click();
    await page.getByRole("link", { name: "Ana", exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("link", { name: "https://clinic.example/hours", exact: true }).click();
    await expect
      .poll(() => window.opened())
      .toEqual([
        "https://maps.example/clinic",
        "https://tickets.example/LUM-212",
        "mailto:ana@example.com",
        "https://clinic.example/hours",
      ]);
    expect(page.url()).toBe(before);
    expect(window.electron.windows()).toHaveLength(1);
  } finally {
    await window.close();
  }
});

test("[A2.desktop.link-refused] a link the system refuses is said on the page, and its address copies", async ({
  world,
}) => {
  const window = await openWindow(
    world,
    await taskWith(world, "The form is [on the portal](https://refused.example/form?id=7)."),
  );
  try {
    const { page, electron } = window;
    const link = page.getByRole("link", { name: "on the portal", exact: true });
    await expect(link).toBeVisible();
    const before = page.url();
    await link.click();
    const said = page.getByRole("status", { name: "Notifications" });
    await expect(said).toContainText("This link could not be opened: Application not found");
    await said.getByRole("button", { name: "Copy link" }).click();
    await expect(said).toContainText("Link copied");
    expect(await electron.evaluate(({ clipboard }) => clipboard.readText())).toBe(
      "https://refused.example/form?id=7",
    );
    expect(page.url()).toBe(before);
  } finally {
    await window.close();
  }
});

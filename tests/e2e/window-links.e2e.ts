// A link in a task, clicked in TTasks's window: a web link and an email address go to the person's
// default app (window.ts records them), and the window stays on the page, alone.
import { expect } from "@playwright/test";
import { test } from "./fixture.ts";
import { openWindow, windowTests } from "./window.ts";

windowTests();

test("[A2.desktop.links] a web or mail link in a task opens in the default app, not in the window", async ({
  world,
}) => {
  const added = (await world.op(world.mira.id, "task.add", {
    tasks: [
      {
        title: "Answer the clinic",
        description:
          "The ticket is [LUM-212](https://tickets.example/LUM-212), mail [Ana](mailto:ana@example.com), and the hours are at https://clinic.example/hours.",
      },
    ],
  })) as { tasks: readonly { ref: string }[] };
  const ref = added.tasks[0]?.ref ?? "";
  const window = await openWindow(world, `/s/${world.mira.id}/task/${ref}`);
  try {
    const { page } = window;
    const origin = new URL(page.url()).origin;
    for (const name of ["LUM-212", "Ana", "https://clinic.example/hours"]) {
      await page.getByRole("link", { name, exact: true }).click();
    }
    await expect
      .poll(() => window.opened())
      .toEqual([
        "https://tickets.example/LUM-212",
        "mailto:ana@example.com",
        "https://clinic.example/hours",
      ]);
    expect(new URL(page.url()).origin).toBe(origin);
    expect(window.electron.windows()).toHaveLength(1);
  } finally {
    await window.close();
  }
});

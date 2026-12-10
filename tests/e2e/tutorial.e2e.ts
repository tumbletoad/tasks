// The tutorial as a person meets it, against the real service process of a fresh install
// (first-run.ts): advised at the end of the first opening, opened from it, and every step a person
// does there done from the step's own window, in the order and by the names its words give, so a
// renamed button, setting or key, or a key the window holds back, fails here before it misleads the
// people who know least. A name the test presses is first found in bold in its step. The agents'
// steps are tried with real agent apps, not here; this test only finds the names those steps give.
// Chromium only: it checks words, not the engine.
import { expect, test as base, type Locator, type Page } from "@playwright/test";
import { TUTORIAL_SPACE } from "../../packages/brand/src/index.ts";
import {
  TUTORIAL_CHAPTERS,
  TUTORIAL_LAST,
  TUTORIAL_PAGE,
  type TutorialStep,
} from "../../packages/service/src/hub/tutorial-steps.ts";
import { startFresh, SLOW_MS, type FreshWorld } from "./first-run.ts";
import {
  atRest,
  eachTheme,
  pathOf,
  picture,
  promptField,
  quickAdd,
  showMore,
  showsSpace,
  signIn,
  spaceSwitcher,
  threadDrawn,
} from "./page.ts";

const test = base.extend<object, { fresh: FreshWorld }>({
  fresh: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const ui = process.env["E2E_UI_BUILD"];
      if (ui === undefined) throw new Error("global-setup.ts did not build the page");
      const world = await startFresh(ui);
      try {
        await use(world);
      } finally {
        await world.close();
      }
    },
    { scope: "worker", timeout: 240_000 },
  ],
});

const steps = TUTORIAL_CHAPTERS.flatMap((chapter) => chapter.steps);

/** The step titled `title`. */
function stepOf(title: string): TutorialStep {
  const step = [...steps, TUTORIAL_LAST].find((one) => one.title === title);
  if (step === undefined) throw new Error(`No step ${title}`);
  return step;
}

/** `name`, which the step `title` names in bold: what the person is told to look for. */
function named(title: string, name: string): string {
  expect(stepOf(title).description, `${title} names ${name}`).toContain(`**${name}**`);
  return name;
}

/** `words`, which the step `title` tells the person to type. */
function typed(title: string, words: string): string {
  expect(stepOf(title).description, `${title} says to type ${words}`).toContain(`\`${words}\``);
  return words;
}

const sideMenu = (page: Page) => page.getByRole("navigation", { name: "Views and projects" });
const row = (page: Page, title: string) =>
  page.locator("main li[data-task]", { hasText: title }).first();
const stepWindow = (page: Page) => page.locator('[data-part="window-dialog"]');

/** Opens the task `title` from the list on screen, as a click on its title does. */
async function openStep(page: Page, title: string): Promise<Locator> {
  await row(page, title).locator('[data-part="title"]').click();
  const window = stepWindow(page);
  await expect(window.getByRole("heading", { name: title })).toBeVisible();
  await threadDrawn(window);
  return window;
}

/** Opens the step `title` from Open, where the steps wait, and returns its window. */
async function fromStep(page: Page, title: string): Promise<Locator> {
  await goTo(page, "Open");
  return openStep(page, title);
}

/** Closes the step's window first, as a step done on the page behind it says to. */
async function closed(window: Locator, title: string): Promise<void> {
  expect(stepOf(title).description, `${title} says to close its window`).toContain(
    "Close this window with Esc.",
  );
  await window.page().keyboard.press("Escape");
  await expect(window).toHaveCount(0);
}

/** Goes to a view of the side menu by its name, under More when it stands there. */
async function goTo(page: Page, name: string): Promise<void> {
  const link = sideMenu(page).getByRole("link", { name: new RegExp(`^${name}(,|$)`, "u") });
  if (!(await link.isVisible())) await showMore(sideMenu(page));
  await link.click();
}

/** Pictures of the page as it is now, in both themes, at a computer's and a phone's width. */
async function pictures(page: Page, fresh: FreshWorld, name: string): Promise<void> {
  await eachTheme(fresh, async (theme) => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await atRest(page);
      await picture(page, `${name}-${theme}-${String(width)}.png`);
    }
  });
  await page.setViewportSize({ width: 1440, height: 900 });
}

test.describe("[S7.tutorial.e2e] The tutorial is advised at the first opening, and every step a person does works by the names it uses @one-browser", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "It checks words, not the engine");

  test("from the first opening through each chapter to the way back to the person's own space", async ({
    page,
    fresh,
  }) => {
    test.setTimeout(600_000);
    // The first opening of a new space ends on the tutorial, advised.
    await signIn(page, fresh, "/");
    await page.getByRole("button", { name: "Get started" }).click({ timeout: SLOW_MS });
    await page.getByRole("textbox", { name: "Name" }).fill("Work");
    await page.getByRole("button", { name: "Make the space" }).click();
    // The common way in: the agent app found on this computer is turned on, then the tutorial.
    await page.getByRole("button", { name: "Turn on and continue" }).click({ timeout: SLOW_MS });
    await page.getByRole("button", { name: "Continue" }).click();
    const start = page.getByRole("button", { name: "Start the tutorial" });
    await expect(start).toBeFocused();
    await pictures(page, fresh, "tutorial-advised");
    await start.click();
    await showsSpace(page, TUTORIAL_SPACE);
    await expect(page).toHaveURL(/\/open$/u);
    for (const chapter of TUTORIAL_CHAPTERS) {
      await expect(page.locator("main").getByRole("heading", { name: chapter.name })).toBeVisible();
    }
    await pictures(page, fresh, "tutorial-open");

    // Your tasks. Each step is opened from Open, where the first step says the steps wait.
    const first = steps[0]?.title ?? "";
    named(first, "Open");
    let window = await fromStep(page, first);
    const done = window.getByRole("checkbox", { name: `Done: ${first}` });
    await done.click();
    await expect(done).toBeChecked();
    await page.getByRole("button", { name: named(first, "Undo") }).click();
    await expect(done).not.toBeChecked();
    await done.click();
    await expect(done).toBeChecked();
    // The step leaves Open behind the window once its check has shown.
    await expect(row(page, first)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(stepWindow(page)).toHaveCount(0);

    const add = "Add a task";
    window = await fromStep(page, add);
    await pictures(page, fresh, "tutorial-close-first");
    await closed(window, add);
    expect(stepOf(add).description).toContain("`n`");
    await page.keyboard.press("n");
    const draft = page.getByRole("dialog", { name: "New task" });
    await draft
      .getByRole("textbox", { name: "Title" })
      .fill(typed(add, "Buy tomato seeds tomorrow p2"));
    await expect(draft.getByText("Inbox")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(stepWindow(page).getByRole("heading", { name: "Buy tomato seeds" })).toBeVisible();
    await page.keyboard.press("Escape");

    const quick = "Catch a thought in the quick add";
    await closed(await fromStep(page, quick), quick);
    await (await quickAdd(page)).fill(typed(quick, "Call the dentist friday"));
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");

    const windowStep = "Work in a task's window";
    window = await fromStep(page, windowStep);
    await window.getByRole("button", { name: `Due, ${named(windowStep, "No date")}` }).click();
    await page
      .getByRole("dialog", { name: "Due date" })
      .getByRole("button", { name: named(windowStep, "Tomorrow") })
      .click();
    await window.getByRole("button", { name: named(windowStep, "Subtask") }).click();
    await page.keyboard.type(typed(windowStep, "A smaller step"));
    await page.keyboard.press("Enter");
    named(windowStep, "Add a note or ask an agent");
    await expect(promptField(window)).toHaveAttribute(
      "aria-placeholder",
      "Add a note or ask an agent",
    );
    await promptField(window).fill(typed(windowStep, "My first note"));
    await page.keyboard.press("Enter");
    const updates = window.getByRole("list", { name: named(windowStep, "Updates") });
    await expect(updates).toContainText("My first note");
    // The person reads the name the step gives over the window's lines, after the step's own words.
    await expect(window.getByText("Updates", { exact: true }).last()).toBeVisible();
    await pictures(page, fresh, "tutorial-step");
    await page.keyboard.press("Escape");

    const sort = "Sort the Inbox";
    await closed(await fromStep(page, sort), sort);
    await goTo(page, named(sort, "Inbox"));
    await row(page, "Buy tomato seeds")
      .getByRole("button", { name: named(sort, "Move to Open") })
      .click();
    await expect(
      row(page, "Buy tomato seeds").getByRole("button", { name: "Move to Open" }),
    ).toHaveCount(0);
    await row(page, "Call the dentist").click({ button: "right" });
    await page.getByRole("menuitem", { name: named(sort, "Move to Trash") }).click();
    await expect(row(page, "Call the dentist")).toHaveCount(0);
    await goTo(page, named(sort, "Trash"));
    await page.getByRole("button", { name: new RegExp(`^${named(sort, "Restore")}`, "u") }).click();

    // Find your way.
    const star = "Star a task for Today";
    await closed(await fromStep(page, star), star);
    named(star, "Open");
    await row(page, "Buy tomato seeds").getByRole("button", { name: "Star" }).click();
    await goTo(page, named(star, "Today"));
    await expect(
      page.getByRole("region", { name: named(star, "Focus") }).getByText("Buy tomato seeds"),
    ).toBeVisible();

    const search = "Search";
    await closed(await fromStep(page, search), search);
    expect(stepOf(search).description).toContain("`/`");
    await page.keyboard.press("/");
    await page.keyboard.type(typed(search, "tomato"));
    await expect(page.getByRole("button", { name: "Buy tomato seeds" }).first()).toBeVisible();
    await page.keyboard.press("Escape");

    const keys = "Move around with the keys";
    await closed(await fromStep(page, keys), keys);
    expect(stepOf(keys).description).toContain("`?`");
    await page.keyboard.press("?");
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("g");
    await page.keyboard.press("o");
    await expect(page).toHaveURL(/\/open$/u);

    // Organise your work.
    const project = "Make a project";
    await closed(await fromStep(page, project), project);
    named(project, "Projects");
    await sideMenu(page)
      .getByRole("button", { name: named(project, "New project") })
      .click();
    await page
      .getByRole("dialog", { name: "New project" })
      .getByRole("textbox", { name: "Name" })
      .fill(typed(project, "Garden"));
    await page.getByRole("button", { name: named(project, "Add project") }).click();
    await goTo(page, named(project, "Open"));
    window = await openStep(page, "Buy tomato seeds");
    await window.getByRole("button", { name: /^T-\d+: move to another project$/u }).click();
    await page.getByRole("option", { name: "Garden" }).click();
    await expect(pathOf(window)).toHaveText(["Garden"]);
    await page.keyboard.press("Escape");

    const write = "Write a page";
    await closed(await fromStep(page, write), write);
    await goTo(page, "Garden");
    await page
      .getByRole("navigation", { name: "Tasks and library" })
      .getByRole("link", { name: named(write, "Library") })
      .click();
    await page.getByRole("button", { name: named(write, "New page") }).click();
    await page
      .getByRole("textbox", { name: "Title of the new page" })
      .fill(typed(write, "When to sow"));
    await page.keyboard.press("Enter");
    await page
      .getByRole("textbox", { name: "The page's text" })
      .fill(typed(write, "Tomatoes go out after the last frost."));
    await page.getByRole("button", { name: named(write, "Preview") }).click();
    await expect(page.getByText("Tomatoes go out after the last frost.")).toBeVisible();

    const routine = "Make a routine";
    await closed(await fromStep(page, routine), routine);
    await (await quickAdd(page)).fill(typed(routine, "Water the plants every saturday #garden"));
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await goTo(page, named(routine, "Routines"));
    await expect(page.locator("main").getByText("Every Saturday")).toBeVisible();

    const levels = "Name your effort levels";
    await closed(await fromStep(page, levels), levels);
    await sideMenu(page)
      .getByRole("link", { name: named(levels, "Settings") })
      .click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings.getByRole("link", { name: named(levels, "Effort levels") }).click();
    const smallest = settings.getByRole("textbox", { name: "Name of level 1" });
    await expect(smallest).toHaveValue("XS");
    await smallest.fill(typed(levels, "Quick"));
    await smallest.press("Tab");
    await expect(page.getByRole("status").getByText("XS renamed to Quick")).toBeVisible();
    await settings.getByRole("button", { name: "Close" }).click();
    await (await quickAdd(page)).fill(typed(levels, "Reply to the plumber effort:quick"));
    await expect(page.getByText("Effort Quick")).toBeVisible();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await goTo(page, "Inbox");
    await expect(row(page, "Reply to the plumber")).toContainText("Quick");

    // Let agents work: the names its steps give, and each request as the person's note to agents.
    for (const asked of TUTORIAL_CHAPTERS.flatMap((chapter) => chapter.steps)) {
      if (asked.toAgents === undefined) continue;
      window = await fromStep(page, asked.title);
      await expect(window.getByRole("list", { name: "Updates" })).toContainText(asked.toAgents);
      await page.keyboard.press("Escape");
    }
    const background = "Let an agent work in the background";
    window = await fromStep(page, background);
    named(background, "Updates");
    await window.getByRole("button", { name: /^Agent:/u }).click();
    await page
      .getByRole("dialog", { name: "The agent Run works with" })
      .getByRole("button", { name: `Access: ${named(background, "Full access")}` })
      .click();
    await expect(
      page.getByRole("menuitemradio", { name: named(background, "Read only") }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(window.getByRole("button", { name: /^Run with/u })).toBeVisible();
    await pictures(page, fresh, "tutorial-agent-step");
    await page.keyboard.press("Escape");
    await goTo(page, "Library");
    await page.getByRole("link", { name: new RegExp(TUTORIAL_PAGE.title, "u") }).click();
    await expect(page.getByRole("heading", { name: /How agents work/u })).toBeVisible();
    await pictures(page, fresh, "tutorial-agents-page");
    const seen = "See what the agents did";
    await closed(await fromStep(page, seen), seen);
    await goTo(page, named(seen, "Activity"));
    named(seen, "More");
    await goTo(page, named(seen, "Completed"));
    await expect(page.locator("main").getByText(first)).toBeVisible();

    // The way back to the person's own space, and the tutorial closed there.
    await closed(await fromStep(page, TUTORIAL_LAST.title), TUTORIAL_LAST.title);
    await spaceSwitcher(page, TUTORIAL_SPACE).click();
    const list = page.getByRole("dialog", { name: "Spaces on this computer" });
    await list.getByRole("link", { name: /^Work/u }).click();
    await showsSpace(page, "Work");
    await spaceSwitcher(page, "Work").click();
    await list
      .getByRole("button", { name: `${named(TUTORIAL_LAST.title, "Close")} ${TUTORIAL_SPACE}` })
      .click();
    await expect(list).toHaveCount(0);

    // Later, the space menu offers it.
    await spaceSwitcher(page, "Work").click();
    const later = list.getByRole("button", { name: TUTORIAL_SPACE, exact: true });
    await expect(later).toBeVisible();
    await pictures(page, fresh, "tutorial-later");
    await page.keyboard.press("Escape");

    // A person who opens a space they had is invited in a line, and the tutorial opens as left.
    await fresh.forgetSpaces();
    await signIn(page, fresh, "/");
    await page.getByRole("button", { name: "Open Work" }).click({ timeout: SLOW_MS });
    await page
      .getByRole("button", { name: /^(Skip for now|Continue)$/u })
      .first()
      .click({ timeout: SLOW_MS });
    const invite = page.locator('[data-part="tutorial-invite"]');
    await expect(invite).toBeVisible();
    await pictures(page, fresh, "tutorial-invited");
    await invite.getByRole("button", { name: "Start the tutorial" }).click();
    await showsSpace(page, TUTORIAL_SPACE);
    await goTo(page, "Completed");
    await expect(page.locator("main").getByText(first)).toBeVisible();
  });
});

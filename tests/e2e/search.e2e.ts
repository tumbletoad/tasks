// The top field's search and quick add end to end, in Chromium and Firefox against
// the real service process with fixture data: a capture's shortcuts shown before it is saved and
// applied after, text that only looks like a shortcut kept as text, search results as one list
// with check-off and undo, a result that changes while the list is open, the keyboard through
// both modes, a space without the word index, and the screenshots in both themes at 1,440 and
// 390 px. Each test makes tasks with words of its own: the tests of one file share its world.
import { expect, type Page } from "@playwright/test";
import { beforeMidnight, day, onOneDay } from "./days.ts";
import { test } from "./fixture.ts";
import {
  quickAdd,
  chip,
  eachTheme,
  taskWindow,
  axeFound,
  picture,
  showsSpace,
  signIn,
  stopClock,
} from "./page.ts";
import { SLOW_MS, topProjects, type World } from "./world.ts";

const searching = (page: Page) => page.getByRole("textbox", { name: "Search" });
const panel = (page: Page) => page.locator("#top-capture");
const toast = (page: Page) => page.locator('[data-part="toast-text"]');
const toastAction = (page: Page) => page.locator('[data-part="toast-action"]');
const group = (page: Page, name: string) => page.locator(`main section[aria-label="${name}"]`);
const titles = (page: Page, name: string) => group(page, name).locator('[data-part="title"]');

interface Added {
  readonly tasks: readonly { readonly ref: string }[];
}

interface Digest {
  readonly as_of: string;
  readonly task: {
    readonly title: string;
    readonly priority: number;
    readonly effort?: string;
    readonly due?: string;
    readonly under?: string;
    readonly focus: boolean;
    readonly status: string;
    readonly blocked_on?: string;
    readonly inbox: boolean;
  };
}

async function addTasks(
  world: World,
  drafts: Record<string, unknown>[],
  as: "user" | "agent" = "user",
): Promise<string[]> {
  const added = (await world.op(world.mira.id, "task.add", { tasks: drafts }, as)) as Added;
  return added.tasks.map((task) => task.ref);
}

const read = async (world: World, ref: string): Promise<Digest> =>
  (await world.op(world.mira.id, "task.get", { task: ref })) as Digest;

/** The one task whose title is exactly `title`, found through the service's search. */
async function taskTitled(world: World, word: string, title: string): Promise<Digest["task"]> {
  const found = (await world.op(world.mira.id, "task.search", { q: word, scope: "all" })) as {
    rows: { ref: string; title: string }[];
  };
  const row = found.rows.find((r) => r.title === title);
  if (row === undefined) throw new Error(`no task is titled ${title}`);
  return (await read(world, row.ref)).task;
}

async function open(page: Page, world: World, path: string): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}${path}`);
  await showsSpace(page, world.mira.name);
}

/** A search's own URL, as a reload or a link opens it: the sign-in's route holds no query. */
async function openSearch(page: Page, world: World, q: string): Promise<void> {
  await open(page, world, "/today");
  await page.goto(`${world.origin}/s/${world.mira.id}/search?q=${encodeURIComponent(q)}`);
  await showsSpace(page, world.mira.name);
}

test.describe("[A7.3.12.m5-10.e2e.capture] A capture shows its shortcuts before it is saved, and lands where they say", () => {
  test("date, priority, effort, area/project and star show as chips; a kept one stays text; Enter adds and never searches", async ({
    page,
    world,
  }) => {
    await onOneDay(async (today, attempt) => {
      // Tomorrow is the page's tomorrow when Enter adds it: one day, so the step runs on one.
      // Each attempt adds a task of its own.
      const word = `larkspur${String(attempt)}`;
      await open(page, world, "/inbox");
      const field = await quickAdd(page);
      await field.fill(`Order the ${word} paint tomorrow p2 effort:m #home/garden *`);
      const chips = panel(page).getByRole("listitem");
      await expect(chips).toHaveText([/^Due /, "P2", "Effort M", "Home › Garden", "Starred"]);
      await expect(panel(page)).toContainText(`Title: Order the ${word} paint`);

      // The person keeps "p2" as text: it goes back into the title, and the field keeps focus.
      await panel(page).getByRole("button", { name: "Keep p2 as text" }).click();
      await expect(chips).toHaveText([/^Due /, "Effort M", "Home › Garden", "Starred"]);
      await expect(panel(page)).toContainText(`Title: Order the ${word} paint p2`);
      await expect(field).toBeFocused();

      await field.press("Enter");
      await expect(toast(page)).toHaveText("Added to Home › Garden");
      await expect(field).toHaveValue("");
      // Enter in the add mode never searched.
      await expect(page).toHaveURL(new RegExp(`/s/${world.mira.id}/inbox$`));
      const task = await taskTitled(world, word, `Order the ${word} paint p2`);
      expect(task).toMatchObject({
        priority: 4,
        effort: "M",
        due: day(1, today.start).iso,
        under: "Home/Garden",
        focus: true,
      });
    });
  });

  test("text that only looks like a shortcut, and markup, stay text; @person waits on them", async ({
    page,
    world,
  }) => {
    const word = "tansy";
    await open(page, world, "/inbox");
    const field = await quickAdd(page);
    const title = `Close #3 by 10:30 for mail@ana.example <b>${word}</b> p10`;
    await field.fill(title);
    // Nothing became a shortcut: no panel, the title is the text.
    await expect(panel(page)).toHaveCount(0);
    await field.press("Enter");
    await expect(page.locator('main [data-part="title"]', { hasText: title })).toHaveCount(1, {
      timeout: SLOW_MS,
    });
    await expect(page.locator("main b")).toHaveCount(0);

    await field.fill(`Signed lease ${word} @Ana`);
    await expect(panel(page).getByRole("listitem")).toHaveText(["Blocked on Ana"]);
    await field.press("Enter");
    await expect(toast(page)).toHaveText("Added to Blocked");
    expect(await taskTitled(world, word, `Signed lease ${word}`)).toMatchObject({
      status: "blocked",
      blocked_on: "Ana",
      inbox: false,
    });
  });

  test("in an area's view a capture lands there, unless the person turns that off", async ({
    page,
    world,
  }) => {
    const word = "yarrow";
    await open(page, world, "/today");
    await page
      .getByRole("navigation")
      .getByRole("link", { name: /^Home, / })
      .click();
    const field = await quickAdd(page);
    await field.fill(`Rake the ${word} leaves`);
    await expect(panel(page).getByRole("listitem")).toHaveText(["Home"]);
    await field.press("Enter");
    await expect(toast(page)).toHaveText("Added to Home");
    expect(await taskTitled(world, word, `Rake the ${word} leaves`)).toMatchObject({
      under: "Home",
    });

    await field.fill(`Sweep the ${word} path`);
    await panel(page).getByRole("button", { name: "Do not put it in Home" }).click();
    await expect(panel(page).getByRole("listitem")).toHaveText(["Inbox"]);
    await field.press("Enter");
    await expect(toast(page)).toHaveText("Added to Inbox");
    expect(await taskTitled(world, word, `Sweep the ${word} path`)).toMatchObject({ inbox: true });
  });
});

test.describe("[A7.top.e2e.search-first] The top field searches first, and the quick add is one press away", () => {
  test("a fresh load shows Search and typing searches; the quick add adds with its shortcuts and stays while the person adds; Escape or leaving it empty returns to search; New task opens the window over a search", async ({
    page,
    world,
  }) => {
    const word = "chokeberry";
    await addTasks(world, [{ title: `Pick the ${word} fruit`, under: "home" }]);
    await open(page, world, "/today");
    const today = new RegExp(`/s/${world.mira.id}/today$`);
    const field = searching(page);
    await expect(field).toHaveAttribute("placeholder", "Search");
    // Focus alone leaves the view where it is: the results come with typing.
    await field.click();
    await expect(page).toHaveURL(today);
    await page.keyboard.type(word);
    await expect(titles(page, "To do")).toHaveText([`Pick the ${word} fruit`]);
    await expect(page).toHaveURL(new RegExp(`/s/${world.mira.id}/search$`));

    // New task opens the window over the search, which stays.
    await page.getByRole("button", { name: "New task" }).click();
    const win = page.locator('[data-part="window-dialog"][data-ref="new"]');
    await expect(win.locator('[data-part="new-title"]')).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(win).toHaveCount(0);
    await expect(field).toHaveValue(word);
    await field.press("Escape");
    await expect(page).toHaveURL(today);
    await expect(field).toHaveValue("");

    // The quick add: its shortcuts show, Enter adds, and it waits for the next task.
    const quick = await quickAdd(page);
    await expect(quick).toBeFocused();
    await quick.fill(`Stew the ${word} p1`);
    await expect(panel(page).getByRole("listitem")).toHaveText(["P1"]);
    await quick.press("Enter");
    await expect(toast(page)).toHaveText("Added to Inbox");
    await expect(quick).toHaveValue("");
    await expect(quick).toBeFocused();
    await expect(page).toHaveURL(today);
    expect(await taskTitled(world, word, `Stew the ${word}`)).toMatchObject({ priority: 1 });

    // Left empty, it searches again.
    await quick.blur();
    await expect(field).toHaveValue("");
    // Escape searches again too; the draft waits for the next switch.
    await quickAdd(page);
    await quick.fill(`Jar the ${word}`);
    await quick.press("Escape");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("");
    await quickAdd(page);
    await expect(quick).toHaveValue(`Jar the ${word}`);
  });
});

test.describe("[A7.3.12.m5-10.e2e.search] Search results are a list like any other, and leaving keeps the draft", () => {
  test("/ goes to the search, results expand and check off with undo and stay put, Escape returns and the quick add's draft waits", async ({
    page,
    world,
  }) => {
    const word = "quince";
    const [first] = await addTasks(world, [
      { title: `Prune the ${word} tree`, under: "home", priority: 1 },
      { title: `Pick ${word} jam jars`, under: "home", priority: 2 },
    ]);
    await open(page, world, "/today");
    const draft = await quickAdd(page);
    await draft.fill("A draft kept while searching");
    await draft.blur();
    await page.keyboard.press("/");
    await expect(searching(page)).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`/s/${world.mira.id}/today$`));

    await searching(page).fill(word);
    await expect(titles(page, "To do")).toHaveCount(2);
    await expect(page).toHaveURL(new RegExp(`/s/${world.mira.id}/search$`));

    // Opening a result puts it in the URL, as in any view.
    const row = page.locator(`main li[data-task="${first ?? ""}"]`);
    await row.locator('[data-part="title"]').click();
    await expect(taskWindow(page, first ?? "")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/search\\?task=${first ?? ""}$`));
    await page.keyboard.press("Escape");
    await expect(taskWindow(page, first ?? "")).toBeHidden();

    // Check-off through the one edit path: the toast's Undo; the row stays, checked, after its hold.
    await row.locator('[data-part="check"]').click();
    await expect(toast(page)).toHaveText("Checked off");
    await expect(toastAction(page)).toHaveText("Undo");
    await expect(page.getByRole("status").filter({ hasText: "Results changed." })).toBeVisible();
    await expect(row).not.toHaveAttribute("data-leaving", /./, { timeout: SLOW_MS });
    await expect(row.locator('[data-part="check"]')).toBeChecked();
    await expect(titles(page, "To do")).toHaveCount(2);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(row.locator('[data-part="check"]')).not.toBeChecked({ timeout: SLOW_MS });

    // Escape leaves the search for where the person was; the draft is as it was.
    await searching(page).click();
    await searching(page).press("Escape");
    await expect(page).toHaveURL(new RegExp(`/s/${world.mira.id}/today$`));
    await expect(searching(page)).toBeFocused();
    await quickAdd(page);
    await expect(draft).toHaveValue("A draft kept while searching");
  });

  test("finished tasks are their own group; a search with words offers to add it as a task in the new task's window, or in the quick add while the window holds a draft", async ({
    page,
    world,
  }) => {
    const word = "sorrel";
    const [done, , dropped] = await addTasks(world, [
      { title: `Sow ${word} seeds`, under: "home", brief: "In trays first." },
      { title: `Cut ${word} for soup`, under: "home" },
      { title: `Dry ${word} leaves`, under: "home", brief: "On the rack." },
    ]);
    await world.op(world.mira.id, "task.finish", {
      task: done,
      outcome: "Sown in the cold frame.\nThe rest of the outcome.",
      base: (await read(world, done ?? "")).as_of,
    });
    await world.op(world.mira.id, "task.finish", {
      task: dropped,
      status: "dropped",
      outcome: "Too damp to dry this year.",
      base: (await read(world, dropped ?? "")).as_of,
    });
    await openSearch(page, world, word);
    await expect(searching(page)).toHaveValue(word);
    await expect(titles(page, "To do")).toHaveText([`Cut ${word} for soup`]);
    await expect(titles(page, "Completed")).toHaveCount(2);
    // A finished task says how it ended where the summary goes, as in Completed.
    const ending = (id: string | undefined) =>
      page.locator(`main li[data-task="${id ?? ""}"] [data-part="ending"] > [dir]`);
    await expect(ending(done)).toHaveText("Sown in the cold frame.");
    await expect(ending(dropped)).toHaveText("Too damp to dry this year.");
    // Their date column says when and how each ended, as in Completed.
    const endedOn = (id: string | undefined) =>
      page.locator(`main li[data-task="${id ?? ""}"] [data-part="row-due"]`);
    await expect(endedOn(done)).toHaveAttribute("data-tip", /^Completed /u);
    await expect(endedOn(dropped)).toHaveAttribute("data-tip", /^Dropped /u);
    // Their summaries do not show beside it.
    await expect(page.locator(`main li[data-task="${done ?? ""}"]`)).not.toContainText("In trays");
    await expect(page.locator(`main li[data-task="${dropped ?? ""}"]`)).not.toContainText("rack");

    // The offer shows before the search answers, and the answer does not move it from under the
    // pointer.
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route("**/api/v1/op/task.search", async (route) => {
      await answered;
      await route.continue().catch(() => undefined);
    });
    await searching(page).fill(`${word} pesto p1 status:open sort:effort`);
    const add = page.getByRole("button", { name: `Add “${word} pesto p1” as a task` });
    await expect(add).toBeVisible();
    const offered = await add.boundingBox();
    answer();
    await expect(page.locator("main")).toContainText("Nothing matches.");
    expect(await add.boundingBox()).toEqual(offered);
    // Only the words go into the new task: the search's filters and its sort stay behind, and its
    // shortcuts are the task's facts.
    await add.click();
    const win = page.locator('[data-part="window-dialog"][data-ref="new"]');
    await expect(win.locator('[data-part="new-title"]')).toHaveValue(`${word} pesto p1`);
    await expect(win.locator('[data-part="new-title"]')).toBeFocused();
    await expect(chip(win, "priority")).toHaveText("P1");

    // Left with its draft, the window keeps it: the next words go to the quick add.
    await page.keyboard.press("Escape");
    await expect(win).toHaveCount(0);
    await searching(page).fill(`${word} chutney`);
    await page.getByRole("button", { name: `Add “${word} chutney” as a task` }).click();
    await expect(win).toHaveCount(0);
    const field = await quickAdd(page);
    await expect(field).toHaveValue(`${word} chutney`);
    await expect(field).toBeFocused();
    await page.locator('[data-part="top-new"]').click();
    await expect(win.locator('[data-part="new-title"]')).toHaveValue(`${word} pesto p1`);
  });

  test("a page is found by its title, with the project that holds it, and opens with the way back to the search, which focuses its row again", async ({
    page,
    world,
  }) => {
    const project = (await topProjects(world)).flatMap((area) => area.projects)[0];
    if (project === undefined) throw new Error("the fixture has no project");
    const title = "Fixture quince samples";
    await world.op(world.mira.id, "page.write", {
      action: "create",
      on: project.id,
      title,
      brief: "Fixture brief of the samples",
      body: "Fixture body.",
      why: "fixture page",
    });
    await openSearch(page, world, "quince samples");
    const found = page.locator('[data-part="found-pages"] [data-part="page-row"]');
    await expect(found).toHaveCount(1, { timeout: SLOW_MS });
    await expect(found).toContainText(title);
    await expect(found).toContainText(project.name);
    await expect(page.locator("main")).not.toContainText("Nothing matches.");
    // A filter is about tasks: no pages.
    await searching(page).fill("quince samples status:open");
    await expect(page.locator("main")).toContainText("Nothing matches.", { timeout: SLOW_MS });
    await expect(found).toHaveCount(0);

    await searching(page).fill("quince samples");
    await found.click();
    await expect(page.locator('[data-part="page-body"]')).toContainText("Fixture body.");
    await expect(page.locator('[data-part="page-back"]')).toHaveText("Search");
    // The way back names Search: the trail names the project.
    await expect(page.locator('[data-part="page-crumb"] a').last()).toHaveText(project.name);
    await page.locator('[data-part="page-back"]').click();
    await expect(found).toContainText(title);
    await expect(found).toBeFocused();
  });
});

test.describe("[A7.3.12.e2e.effort-sort] A search sorted by effort shows quick work first, one group per effort", () => {
  test("sort:effort groups To do by the scale's order, tasks without an effort last; sort:-effort turns it round", async ({
    page,
    world,
  }) => {
    const word = "bramble";
    await addTasks(world, [
      { title: `Rebuild the ${word} shed`, under: "home", effort: "L" },
      { title: `Oil the ${word} gate`, under: "home", effort: "S" },
      { title: `Think about ${word} paths`, under: "home" },
      { title: `Paint the ${word} fence`, under: "home", effort: "M" },
    ]);
    await openSearch(page, world, `${word} sort:effort`);
    const headings = page.locator("main section[aria-label]");
    await expect(headings).toHaveCount(4);
    expect(
      await headings.evaluateAll((all) => all.map((s) => s.getAttribute("aria-label"))),
    ).toEqual(["Effort S", "Effort M", "Effort L", "No effort set"]);
    await expect(titles(page, "Effort S")).toHaveText([`Oil the ${word} gate`]);
    await expect(titles(page, "No effort set")).toHaveText([`Think about ${word} paths`]);
    await picture(page, "search-effort-1440.png");

    await searching(page).fill(`${word} sort:-effort`);
    await expect(headings.first()).toHaveAttribute("aria-label", "Effort L");
    await expect(headings.last()).toHaveAttribute("aria-label", "No effort set");
  });
});

test.describe("[A7.3.12.e2e.search-lands] A search's sections arrive from the top down, and the page stays at its top", () => {
  test("the completed tasks are asked for once the open ones answered, and scroll nothing: the offer to add stays whole under the field", async ({
    page,
    world,
  }) => {
    const word = "greengage";
    const refs = await addTasks(
      world,
      Array.from({ length: 9 }, (_, i) => ({
        title: `Pick ${word} batch ${String(i + 1)}`,
        under: "home",
      })),
    );
    for (const ref of refs.slice(0, 2)) {
      await world.op(world.mira.id, "task.finish", {
        task: ref,
        outcome: "Picked.",
        base: (await read(world, ref)).as_of,
      });
    }
    await open(page, world, "/today");
    // Results taller than the window, so a scroll could happen.
    await page.setViewportSize({ width: 1440, height: 600 });
    // What the page asks and hears of the search, in order.
    const heard: string[] = [];
    const scopeOf = (body: unknown) => (body as { scope?: string }).scope ?? "next";
    page.on("request", (request) => {
      if (request.url().endsWith("/op/task.search"))
        heard.push(`ask ${scopeOf(request.postDataJSON())}`);
    });
    page.on("response", (response) => {
      if (response.url().endsWith("/op/task.search"))
        heard.push(`answer ${scopeOf(response.request().postDataJSON())}`);
    });
    let releaseOpen: () => void = () => undefined;
    const openGate = new Promise<void>((resolve) => {
      releaseOpen = resolve;
    });
    await page.route("**/api/v1/op/task.search", async (route) => {
      if (scopeOf(route.request().postDataJSON()) === "active") await openGate;
      await route.continue().catch(() => undefined);
    });
    await searching(page).fill(word);
    await expect.poll(() => heard).toContain("ask active");
    await expect(titles(page, "To do")).toHaveCount(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    releaseOpen();
    await expect(titles(page, "To do")).toHaveCount(7);
    await expect(titles(page, "Completed")).toHaveCount(2);
    expect(heard.indexOf("ask finished")).toBeGreaterThan(heard.indexOf("answer active"));
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    const add = page.getByRole("button", { name: `Add “${word}” as a task` });
    const field = await searching(page).boundingBox();
    const offer = await add.boundingBox();
    expect(offer?.y ?? 0).toBeGreaterThan((field?.y ?? 0) + (field?.height ?? 0));
    await page.unroute("**/api/v1/op/task.search");
  });
});

test.describe("[A7.3.12.e2e.search-pages] A word in many tasks shows its first page at once, and the rest when asked", () => {
  test("To do shows fifty under the true count, Show more reads on to the rest and Completed; a search typed over sends nothing more", async ({
    page,
    world,
  }) => {
    const word = "tamarillo";
    const refs: string[] = [];
    for (let batch = 0; batch < 3; batch += 1) {
      refs.push(
        ...(await addTasks(
          world,
          Array.from({ length: 20 }, (_, i) => ({
            title: `Jar ${word} batch ${String(batch * 20 + i + 1)}`,
            under: "home",
          })),
        )),
      );
    }
    for (const ref of refs.slice(0, 2)) {
      await world.op(world.mira.id, "task.finish", {
        task: ref,
        outcome: "Bottled.",
        base: (await read(world, ref)).as_of,
      });
    }
    await open(page, world, "/today");
    const asked: { q?: string; scope?: string; cursor?: string }[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/op/task.search"))
        asked.push(request.postDataJSON() as (typeof asked)[number]);
    });
    // The open tasks of the search typed first answer only once it was typed on.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/v1/op/task.search", async (route) => {
      const body = route.request().postDataJSON() as (typeof asked)[number];
      if (body.q === "tamarill" && body.scope === "active") await gate;
      await route.continue().catch(() => undefined);
    });
    await searching(page).fill("tamarill");
    await expect.poll(() => asked.some((a) => a.q === "tamarill")).toBe(true);
    await searching(page).fill(word);

    const status = page.getByRole("main").locator('p[role="status"]').first();
    await expect(status).toHaveText("58 to do, 2 completed");
    const first = group(page, "To do").locator("li[aria-setsize]").first();
    await expect(first).toHaveAttribute("aria-setsize", "50");
    await expect(group(page, "Completed")).toHaveCount(0);
    expect(asked.filter((a) => a.cursor !== undefined)).toHaveLength(0);

    const held = page.waitForResponse(
      (response) =>
        response.url().endsWith("/op/task.search") &&
        (response.request().postDataJSON() as (typeof asked)[number]).q === "tamarill",
    );
    release();
    await (await held).finished();
    await page.getByRole("button", { name: "Show more to do", exact: true }).click();
    await expect(first).toHaveAttribute("aria-setsize", "58");
    await expect(titles(page, "Completed")).toHaveCount(2);
    await expect(page.getByRole("button", { name: /^Show more/u })).toHaveCount(0);
    // The search typed over never asked for its completed tasks.
    expect(asked.filter((a) => a.q === "tamarill").map((a) => a.scope)).not.toContain("finished");
    await page.unroute("**/api/v1/op/task.search");
  });
});

test.describe("[A7.3.12.m5-10.e2e.changes] A result that changes while the list is open stays put and offers a refresh", () => {
  test("a new match and a task that stops matching show only after Refresh; an edit shows in place", async ({
    page,
    world,
  }) => {
    const word = "medlar";
    const [kept, leaving] = await addTasks(world, [
      { title: `Prune the ${word} hedge`, under: "home" },
      { title: `Net the ${word} fruit`, under: "home" },
    ]);
    await openSearch(page, world, word);
    await expect(titles(page, "To do")).toHaveCount(2);
    const changed = page.getByRole("status").filter({ hasText: "Results changed." });
    await expect(changed).toHaveCount(0);
    const shownBefore = await titles(page, "To do").allTextContents();
    const keptRow = page.locator(`main li[data-task="${kept ?? ""}"]`);
    const keptAt = (await keptRow.boundingBox())?.y;

    // An agent adds a match and retitles another so it no longer matches.
    await addTasks(world, [{ title: `Order ${word} saplings`, under: "home" }], "agent");
    const { as_of } = await read(world, leaving ?? "");
    await world.op(
      world.mira.id,
      "task.update",
      { task: leaving, set: { title: "Net the plum fruit" }, base: as_of },
      "agent",
    );
    await expect(changed).toBeVisible();
    // Nothing jumped in or out or moved: the retitled row shows its new title where it was.
    await expect(titles(page, "To do")).toHaveText(
      shownBefore.map((title) =>
        title === `Net the ${word} fruit` ? "Net the plum fruit" : title,
      ),
    );
    expect((await keptRow.boundingBox())?.y).toBe(keptAt);

    await changed.getByRole("button", { name: "Refresh" }).click();
    // The service's ranking decides the order; which tasks show is what the refresh changes.
    await expect
      .poll(async () => (await titles(page, "To do").allTextContents()).sort(), {
        timeout: SLOW_MS,
      })
      .toEqual([`Order ${word} saplings`, `Prune the ${word} hedge`].sort());
    await expect(changed).toHaveCount(0);
  });
});

test.describe("[A7.3.12.e2e.equals-filter] A filter written with = is read as the service reads it", () => {
  test("p=3 is a filter: a change of priority offers a refresh, and Add takes only the words", async ({
    page,
    world,
  }) => {
    const word = "quince";
    const [moved] = await addTasks(world, [
      { title: `Water the ${word} pots`, under: "home", priority: 3 },
      { title: `Feed the ${word} pots`, under: "home", priority: 3 },
    ]);
    await openSearch(page, world, `${word} p=3`);
    await expect(titles(page, "To do")).toHaveCount(2);
    await expect(page.getByRole("button", { name: `Add “${word}” as a task` })).toBeVisible();
    const changed = page.getByRole("status").filter({ hasText: "Results changed." });
    await expect(changed).toHaveCount(0);
    const { as_of } = await read(world, moved ?? "");
    await world.op(
      world.mira.id,
      "task.update",
      { task: moved, set: { priority: 2 }, base: as_of },
      "agent",
    );
    await expect(changed).toBeVisible({ timeout: SLOW_MS });
  });
});

test.describe("[A5.3.13.e2e.search-now] A search result changes the task as it shows it", () => {
  test("a checked-off result someone dropped while the page heard nothing: its window says it is read again and offers nothing, then shows Dropped", async ({
    page,
    world,
  }) => {
    const word = "ledger";
    const [ref] = await addTasks(world, [{ title: `Close the ${word} ledger`, inbox: true }]);
    if (ref === undefined) throw new Error("the task was not added");
    await world.op(world.mira.id, "task.finish", {
      task: ref,
      base: (await read(world, ref)).as_of,
    });
    // The page's feed through the test: while it is deaf, the page hears no change.
    let deaf = false;
    let missed = 0;
    await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
      const server = ws.connectToServer();
      server.onMessage((message) => {
        const batch = JSON.parse(String(message)) as { type?: unknown; events?: unknown[] };
        if (deaf && batch.type === "batch" && (batch.events?.length ?? 0) > 0) missed += 1;
        else ws.send(message);
      });
    });
    /** Changes the page does not hear, then one it does: it asks for a fresh snapshot. */
    const away = async (changes: () => Promise<unknown>) => {
      const before = missed;
      deaf = true;
      await changes();
      await expect.poll(() => missed, { timeout: SLOW_MS }).toBeGreaterThan(before);
      deaf = false;
      await addTasks(world, [{ title: `Sweep the porch ${String(missed)}`, inbox: true }]);
    };
    await openSearch(page, world, word);
    await page.locator(`main li[data-task="${ref}"] [data-part="title"]`).click();
    const row = taskWindow(page, ref);
    await expect(row.locator('[data-part="lifecycle"]')).toHaveText("Status, Checked off");

    // The page's read of the task waits, then fails once.
    let answer: () => void = () => undefined;
    const waiting = new Promise<void>((resolve) => {
      answer = resolve;
    });
    let failing = true;
    await page.route("**/api/v1/op/task.get", async (route) => {
      await waiting;
      if (failing) await route.abort();
      else await route.continue();
    });
    // Another window reopens the task and drops it while the page hears nothing.
    await away(async () => {
      const reopened = (await world.op(world.mira.id, "task.reopen", {
        task: ref,
        reason: "Not closed after all",
        base: (await read(world, ref)).as_of,
      })) as { as_of: string };
      await world.op(world.mira.id, "task.finish", {
        task: ref,
        status: "dropped",
        outcome: "Not needed.",
        base: reopened.as_of,
      });
    });
    const unresolved = row.locator('[data-part="unresolved"]');
    await expect(unresolved).toHaveText(
      "This task changed while the page was away. Reading it again.",
      { timeout: SLOW_MS },
    );
    await expect(row.locator('[data-part="reopen"]')).toBeHidden();
    await expect(row.locator('[data-part="check"]')).toBeDisabled();
    await picture(page, "search-reading-again-1440.png");
    await page.setViewportSize({ width: 390, height: 900 });
    await picture(page, "search-reading-again-390.png");
    await page.setViewportSize({ width: 1440, height: 900 });

    answer();
    await expect(unresolved).toContainText("could not be read again", { timeout: SLOW_MS });
    await expect(row.locator('[data-part="reopen"]')).toBeHidden();
    await picture(page, "search-read-failed-1440.png");
    await page.setViewportSize({ width: 390, height: 900 });
    await picture(page, "search-read-failed-390.png");
    await page.setViewportSize({ width: 1440, height: 900 });

    // The next fresh snapshot reads it again: the result shows it dropped, in its place.
    failing = false;
    await away(() => addTasks(world, [{ title: "Sweep the yard", inbox: true }]));
    await expect(unresolved).toHaveCount(0, { timeout: SLOW_MS });
    await expect(row.locator('[data-part="lifecycle"]')).toHaveText("Status, Dropped");
    await expect(row.locator('[data-part="reopen"]')).toBeVisible();
    // Nothing the stale card offered went out: the task is as the other person left it.
    expect((await read(world, ref)).task).toMatchObject({ lifecycle: "archived" });
    await picture(page, "search-dropped-1440.png");
    await page.setViewportSize({ width: 390, height: 900 });
    await picture(page, "search-dropped-390.png");
  });
});

test.describe("[A5.3.13.e2e.search-address] What the person types in the top field stays out of the address", () => {
  test("a result opened while typing stays open when the refined query lands, and its address in a fresh tab opens the task over its own view", async ({
    page,
    world,
  }) => {
    const word = "mulberry";
    const query = `${word} jam`;
    const [ref] = await addTasks(world, [{ title: query, under: "home" }]);
    await page.clock.install();
    await openSearch(page, world, word);
    const title = titles(page, "To do").filter({ hasText: query });
    await expect(title).toBeVisible();
    await stopClock(page);
    await searching(page).fill(query);
    await title.click();
    const address = `${world.origin}/s/${world.mira.id}/search?task=${ref ?? ""}`;
    await expect(page).toHaveURL(address);

    await page.clock.resume();
    await expect(page.getByRole("button", { name: `Add “${query}” as a task` })).toBeVisible();
    await expect(page).toHaveURL(address);
    await expect(taskWindow(page, ref ?? "")).toBeVisible();
    await picture(page, "search-opened-during-typing.png");

    // The address copied into a fresh tab holds no words: it opens the task over its own view.
    const fresh = await page.context().newPage();
    await fresh.goto(address);
    await expect(taskWindow(fresh, ref ?? "")).toBeVisible({ timeout: SLOW_MS });
    await expect(fresh).not.toHaveURL(/\/search/u);
    await fresh.close();
  });

  test("a draft switched to search, the search typed on and a result's window: the address holds none of the words; a reload, Back and Forward bring the search back", async ({
    page,
    world,
  }) => {
    const word = "juniper";
    const [first] = await addTasks(world, [
      { title: `Bottle the ${word} cordial`, under: "home", priority: 1 },
      { title: `Sieve ${word} jelly`, under: "home", priority: 2 },
    ]);
    const address = new RegExp(`/s/${world.mira.id}/search$`);
    await open(page, world, "/today");
    await (await quickAdd(page)).fill(`Bottle the ${word}`);
    await page.getByRole("button", { name: "Search instead" }).click();
    await expect(searching(page)).toHaveValue(`Bottle the ${word}`);
    await expect(titles(page, "To do")).toHaveText([`Bottle the ${word} cordial`]);
    await expect(page).toHaveURL(address);

    // Typing on: no words in the address, and no history entry per keystroke.
    const entries = await page.evaluate(() => history.length);
    await searching(page).fill("");
    await searching(page).pressSequentially(word);
    await expect(
      page.getByRole("button", { name: `Add “${word}” as a task`, exact: true }),
    ).toBeVisible();
    await expect(titles(page, "To do")).toHaveCount(2);
    await expect(page).toHaveURL(address);
    expect(await page.evaluate(() => history.length)).toBe(entries);

    // The skip link takes the keyboard to the list's first row without leaving the search's entry.
    const skip = page.getByRole("link", { name: "Skip to the list" });
    await skip.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator('main [data-row-line] [data-part="title"]').first()).toBeFocused();
    await expect(page).toHaveURL(address);
    expect(await page.evaluate(() => history.length)).toBe(entries);

    // A result's window is in the address, as in any view; the words still are not.
    const title = page.locator(`main li[data-task="${first ?? ""}"] [data-part="title"]`);
    const shown = taskWindow(page, first ?? "");
    await title.click();
    await expect(shown).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/s/${world.mira.id}/search\\?task=${first ?? ""}$`));
    expect(page.url()).not.toContain(word);
    // An entry with a fragment (an older build's skip link) keeps its search on reload too.
    await page.evaluate(() => {
      history.replaceState(history.state, "", `${location.pathname}${location.search}#main`);
    });

    await page.reload();
    await showsSpace(page, world.mira.name);
    await expect(searching(page)).toHaveValue(word);
    await expect(titles(page, "To do")).toHaveCount(2);
    await expect(shown).toBeVisible();

    // Back closes the window over the search, and Back again leaves the search.
    await page.goBack();
    await expect(page).toHaveURL(address);
    await expect(shown).toBeHidden();
    await expect(searching(page)).toHaveValue(word);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/s/${world.mira.id}/today$`));
    await expect(searching(page)).toHaveValue("");
    await page.goForward();
    await expect(searching(page)).toHaveValue(word);
    await expect(titles(page, "To do")).toHaveCount(2);
    expect(page.url()).not.toContain(word);
  });

  test("an older link with words in ?q= opens its search and the words leave the address; Today's Late link works in a new tab", async ({
    page,
    world,
  }) => {
    const word = "bilberry";
    const [first] = await addTasks(world, [
      { title: `Poach the ${word} halves`, under: "home", priority: 1 },
    ]);
    const address = new RegExp(`/s/${world.mira.id}/search$`);
    await openSearch(page, world, word);
    await expect(searching(page)).toHaveValue(word);
    await expect(titles(page, "To do")).toHaveText([`Poach the ${word} halves`]);
    await expect(page).toHaveURL(address);
    const title = page.locator(`main li[data-task="${first ?? ""}"] [data-part="title"]`);
    await title.click();
    await expect(page).toHaveURL(new RegExp(`/s/${world.mira.id}/search\\?task=${first ?? ""}$`));
    await page.reload();
    await showsSpace(page, world.mira.name);
    await expect(searching(page)).toHaveValue(word);

    await page.goto(`${world.origin}/s/${world.mira.id}/today`);
    const late = page.getByRole("link", { name: /^Late: / });
    const href = (await late.getAttribute("href")) ?? "";
    expect(href).toMatch(/\/search\?q=is%3Aoverdue$/);
    const tab = await page.context().newPage();
    await tab.goto(`${world.origin}${href}`);
    await showsSpace(tab, world.mira.name);
    await expect(searching(tab)).toHaveValue("is:overdue");
    await expect(tab).toHaveURL(address);
    await tab.close();
  });
});

test.describe("[A5.3.13.e2e.search-day] A search left open is read again on the page's next day", () => {
  test("over midnight and when shown again on a later day, without a refresh offer, the field and its focus kept", async ({
    page,
    world,
  }) => {
    const word = "sloe";
    await addTasks(world, [{ title: `Steep the ${word} gin`, under: "home", priority: 1 }]);
    const first = day(0);
    let reads = 0;
    page.on("request", (request) => {
      if (request.url().endsWith("/api/v1/op/task.search")) reads += 1;
    });
    await page.clock.install({ time: beforeMidnight(first) });
    await open(page, world, "/today");
    await page.keyboard.press("/");
    await searching(page).pressSequentially(word);
    await expect(titles(page, "To do")).toHaveText([`Steep the ${word} gin`]);
    const before = reads;

    await page.clock.runFor(3 * 60_000);
    await expect.poll(() => reads).toBeGreaterThan(before);
    const overnight = reads;
    await page.clock.setSystemTime(day(2, first.start).start + 7 * 3_600_000);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect.poll(() => reads).toBeGreaterThan(overnight);

    await expect(titles(page, "To do")).toHaveText([`Steep the ${word} gin`]);
    await expect(page.getByRole("status").filter({ hasText: "Results changed." })).toHaveCount(0);
    await expect(searching(page)).toHaveValue(word);
    await expect(searching(page)).toBeFocused();
  });
});

test.describe("[A7.3.12.m5-10.e2e.keyboard] Both modes by keyboard alone", () => {
  test("/ and typing, Enter to the first result, arrows and Enter in the list, / back, Escape out; the switch carries the text", async ({
    page,
    world,
  }) => {
    const word = "loquat";
    await addTasks(world, [
      { title: `Wrap the ${word} crates`, under: "home", priority: 1 },
      { title: `Label ${word} preserves`, under: "home", priority: 2 },
    ]);
    await open(page, world, "/today");
    await page.keyboard.press("/");
    await expect(searching(page)).toBeFocused();
    await page.keyboard.type(word);
    const shown = titles(page, "To do");
    await expect(shown).toHaveCount(2);
    await page.keyboard.press("Enter");
    await expect(shown.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(shown.nth(1)).toBeFocused();
    await page.keyboard.press("Enter");
    const opened = page.locator('[data-part="window-dialog"]');
    await expect(opened).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(opened).toBeHidden();
    await expect(shown.nth(1)).toBeFocused();
    await page.keyboard.press("/");
    await expect(searching(page)).toBeFocused();
    await expect(searching(page)).toHaveValue(word);
    // Enter straight after typing a new search reaches that search's first result, not the
    // previous one's.
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(`${word} preserves`);
    await page.keyboard.press("Enter");
    await expect(shown).toHaveText([`Label ${word} preserves`]);
    await expect(shown.first()).toBeFocused();
    await page.keyboard.press("/");
    await expect(searching(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(new RegExp(`/s/${world.mira.id}/today$`));
    await expect(searching(page)).toBeFocused();

    // The switch takes the draft along as the search, and the search back along as the draft.
    const field = await quickAdd(page);
    await page.keyboard.type(`Wrap the ${word}`);
    await page.getByRole("button", { name: "Search instead" }).click();
    await expect(searching(page)).toHaveValue(`Wrap the ${word}`);
    await expect(shown).toHaveText([`Wrap the ${word} crates`]);
    await page.getByRole("button", { name: "Quick add" }).click();
    await expect(field).toHaveValue(`Wrap the ${word}`);
    await expect(field).toBeFocused();

    // The area type-ahead: Tab takes the first suggestion.
    await field.fill(`Stack ${word} #ho`);
    await expect(panel(page).getByRole("listbox", { name: "Projects" })).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(field).toHaveValue(`Stack ${word} #home `);
    await expect(panel(page).getByRole("listitem")).toHaveText(["Home"]);
  });
});

test.describe("[A7.3.12.m5-10.e2e.screens] The capture and the search in both themes: screenshots and axe", () => {
  test("Sumi and Washi at 1,440 px and 390 px, the capture's chips and the results with a refresh, axe clean", async ({
    browser,
    world,
  }) => {
    const word = "damson";
    await addTasks(world, [
      {
        title: `Bottle the ${word} gin`,
        under: "home/garden",
        priority: 1,
        due: day(2).iso,
      },
      {
        title: `Ask about ${word} rootstock`,
        under: "lumen",
        status: "blocked",
        blocked_on: "Ana Reyes",
        inbox: false,
      },
      { title: `Plant ${word} whips`, under: "home", priority: 3 },
    ]);
    // A finished match, so the results show the Completed group and how its task ended.
    const [picked] = await addTasks(world, [
      { title: `Pick the ${word} crop`, under: "home", brief: "Before the first frost." },
    ]);
    await world.op(world.mira.id, "task.finish", {
      task: picked,
      outcome: "Eleven kilos, most of it for jam.",
      base: (await read(world, picked ?? "")).as_of,
    });
    await eachTheme(world, async (theme) => {
      const context = await browser.newContext({
        bypassCSP: true,
        viewport: { width: 1440, height: 900 },
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        await open(page, world, "/today");
        await picture(page, `top-rest-${theme}-1440.png`);
        await page.setViewportSize({ width: 390, height: 900 });
        await picture(page, `top-rest-${theme}-390.png`);
        await page.setViewportSize({ width: 1440, height: 900 });
        const field = await quickAdd(page);
        await field.fill(`Order ${word} netting by fri p1 #home/garden * @Jonas`);
        await expect(panel(page).getByRole("listitem")).toHaveCount(5);
        await picture(page, `capture-${theme}-1440.png`);
        // The bar with the capture's panel, and the results: the page has no heading by design.
        expect(await axeFound(page, ["header", "main"]), `axe on the capture in ${theme}`).toEqual(
          [],
        );
        await page.setViewportSize({ width: 390, height: 900 });
        await picture(page, `capture-${theme}-390.png`);
        await expectNoSideScroll(page);

        await page.setViewportSize({ width: 1440, height: 900 });
        await field.fill("");
        await field.blur();
        // The pointer leaves the switch it pressed, which would show its label.
        await page.mouse.move(700, 600);
        await page.keyboard.press("/");
        await page.keyboard.type(word);
        // Three tasks, and the one the first theme's run added.
        await expect(titles(page, "To do")).toHaveCount(theme === "sumi" ? 3 : 4);
        // An agent's new match: the line that offers a refresh.
        await addTasks(
          world,
          [{ title: `Net the ${word} tree (${theme})`, under: "home" }],
          "agent",
        );
        await expect(
          page.getByRole("status").filter({ hasText: "Results changed." }),
        ).toBeVisible();
        await picture(page, `search-${theme}-1440.png`);
        expect(await axeFound(page, ["header", "main"]), `axe on the results in ${theme}`).toEqual(
          [],
        );
        await page.setViewportSize({ width: 390, height: 900 });
        await picture(page, `search-${theme}-390.png`, { fullPage: true });
        await expectNoSideScroll(page);
      } finally {
        await context.close();
      }
    });
  });
});

async function expectNoSideScroll(page: Page): Promise<void> {
  const scroll = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(scroll, "horizontal scroll").toBeLessThanOrEqual(0);
}

// The task's window end to end, in Chromium and Firefox against the real service process with
// fixture data.
//
// Verify line: no fact string twice in a task's window; a link to a task in each lifecycle opens its
// window over the view that holds it; the keyboard path passes; opening and closing never moves the
// list. Also: untrusted text in every part of a task stays text, only allowed schemes become links,
// no CSP report, axe finds nothing in the window in either theme, and the screenshots in Sumi and
// Washi at 1,440 px and 390 px for review.
import { expect, type Locator, type Page } from "@playwright/test";
import { FAKE_INSTANCE } from "./fake-terminal.ts";
import { test } from "./fixture.ts";
import {
  axeFound,
  chip,
  drawnNow,
  eachTheme,
  hold,
  LINE_END,
  openTask,
  pathOf,
  picture,
  pictures,
  promptField,
  showsSpace,
  signIn,
  taskWindow,
  threadDrawn,
  violations,
  watchViolations,
  expectWords,
} from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

interface Added {
  readonly tasks: readonly { readonly ref: string }[];
}

/** A task added as the person at a terminal does, with a fresh request ID. Its reference. */
async function addTask(world: World, draft: Record<string, unknown>): Promise<string> {
  const added = (await world.op(world.mira.id, "task.add", { tasks: [draft] })) as Added;
  const ref = added.tasks[0]?.ref;
  if (ref === undefined) throw new Error("the task was not added");
  return ref;
}

const asOf = async (world: World, ref: string): Promise<string> =>
  ((await world.op(world.mira.id, "task.get", { task: ref })) as { as_of: string }).as_of;

/** A task with something in every part of the expanded task, untrusted text included. */
async function richTask(world: World, tag: string): Promise<{ ref: string; title: string }> {
  const title = `Fix appointment time zones (${tag})`;
  const ref = await addTask(world, {
    title,
    brief: `Store UTC plus the clinic's zone ID, then convert once (${tag})`,
    under: "lumen/lumen-portal",
    priority: 1,
    effort: "M",
    due: "+3d",
    description:
      "Appointment times shift by **one hour** after the DST change.\n\n" +
      "- Only bookings made before the change\n- New bookings look right\n\n" +
      '<script>window.__xss = 1</script> <img src=x onerror="window.__xss = 2">\n\n' +
      "See [the runbook](https://docs.example/runbook) and [this](javascript:window.__xss=3).",
    sources: [
      {
        kind: "email",
        title: "Wrong appointment times since Sunday",
        who: "Ana Reyes",
        url: "https://mail.example/m/1",
      },
      {
        kind: "ticket",
        key: `jira:LUM-${tag}`,
        title: "Appointments off by one hour",
        url: "https://tickets.example/LUM",
      },
      { kind: "chat", title: "#lumen-dev", who: "Jonas Berg", url: "javascript:window.__xss=4" },
      // A source whose own text is the task's title: its line names its kind instead.
      { kind: "doc", title, url: "https://docs.example/brief" },
    ],
  });
  const space = world.mira.id;
  await world.op(space, "entry.add", {
    task: ref,
    kind: "note",
    for_agents: true,
    text: "Keep the old export format until the clinic confirms the change.",
  });
  await world.op(
    space,
    "entry.add",
    { task: ref, kind: "evidence", text: "Reproduced with the clinic export: **one hour** off." },
    "agent",
  );
  for (let i = 1; i <= 6; i += 1) {
    await world.op(
      space,
      "entry.add",
      { task: ref, kind: "progress", text: `Checked clinic ${String(i)} of 6.` },
      "agent",
    );
  }
  return { ref, title };
}

/**
 * Every fact string the task's window shows, as the person sees it: the title and the brief, the
 * chips, the main column's lines, and the thread's entry texts. An entry's actor and time are its
 * label, not a fact, and repeat by design; the header's path is the way to the task's place.
 */
const shownFacts = (dialog: Locator) =>
  dialog.evaluate((root) => {
    const visible = (e: Element) =>
      (e as HTMLElement).checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const chosen = [
      ...root.querySelectorAll(
        '[data-part="window-title"], [data-part="summary"] [dir], [data-fact], [data-part="entry-text"], [role="group"][aria-label="Facts"] > *',
      ),
    ];
    // Each text once: an element inside another chosen one is that one's text already.
    return chosen
      .filter((e) => !chosen.some((other) => other !== e && other.contains(e)))
      .filter(visible)
      .map((e) => e.textContent.trim())
      .filter((text) => text !== "");
  });

/** Where the list is: the page's scroll, and where a row stands on screen and how wide. */
const placeOf = (page: Page, ref: string) =>
  page.evaluate((r) => {
    const box = document.querySelector(`main li[data-task="${r}"]`)?.getBoundingClientRect();
    return {
      scroll: window.scrollY,
      top: box?.top ?? Number.NaN,
      width: box?.width ?? Number.NaN,
    };
  }, ref);

test.describe("[A7.3.12.m5-06.e2e.expanded] The task's window: each fact once, untrusted text as text", () => {
  test("content, sources with their own text, the project's folder, the thread and the chips, each fact once", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const { ref, title } = await richTask(world, tag);
    await watchViolations(page);
    await page.addInitScript(() => {
      (window as unknown as { __xss: number }).__xss = 0;
    });
    await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
    await showsSpace(page, world.mira.name);

    // The link lands on the host view, its project's screen, with the task's window over it.
    await expect(page).toHaveURL(
      new RegExp(`/s/${world.mira.id}/project/[a-z0-9_]+\\?task=${ref}$`),
      {
        timeout: SLOW_MS,
      },
    );
    await expect(page.getByRole("link", { name: /^Lumen portal, / })).toHaveAttribute(
      "aria-current",
      "page",
    );
    const body = taskWindow(page, ref);
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
    await expect(body.locator('[data-part="window-heading"]')).toBeFocused();
    // Its circle's name says what the rows' circles say: the task, and its priority.
    await expect(body.locator('[data-part="check"]')).toHaveAccessibleName(
      `Done: ${title}, priority 1`,
    );
    // The header: the path to the task, each part a link, then the task's reference, which moves
    // it.
    await expect(pathOf(body)).toHaveText(["Lumen", "Lumen portal"]);
    await expect(body.locator('[data-part="area"]')).toHaveText(ref);
    await expect(body.locator('[data-part="area"]')).toHaveAccessibleName(
      `${ref}: move to another project`,
    );

    // Sources show their own text: no kind label, a ticket's key first, the person after.
    const sources = body.locator('[data-part="source"]');
    await expect(sources).toHaveCount(4, { timeout: SLOW_MS });
    const mail = body.locator('[data-part="source"][data-kind="email"]');
    await expect(mail).toContainText("Wrong appointment times since Sunday");
    await expect(mail).toContainText("· Ana Reyes");
    await expect(mail).not.toContainText("Email");
    await expect(mail.locator("a")).toHaveAttribute("href", "https://mail.example/m/1");
    await expect(mail.locator("a")).toHaveAttribute("rel", "noopener noreferrer");
    const ticket = body.locator('[data-part="source"][data-kind="ticket"]');
    await expect(ticket).toContainText(`LUM-${tag}`);
    await expect(ticket).toContainText("Appointments off by one hour");
    // A source whose link has a blocked scheme is text.
    await expect(body.locator('[data-part="source"][data-kind="chat"] a')).toHaveCount(0);
    // A source whose text repeats the title shows its kind's name, still a link.
    const doc = body.locator('[data-part="source"][data-kind="doc"]');
    await expect(doc.locator("[data-fact]")).toHaveText("Document");
    await expect(doc.locator("a")).toHaveAttribute("href", "https://docs.example/brief");
    // No folder of its own: it opens in its project's, the last chip.
    const place = chip(body, "place");
    await expect(place).toHaveAttribute("data-state", "here");
    await expect(place).toContainText(world.portal);

    // The context is Markdown, never HTML: the markup shows as text and nothing of it runs.
    const context = body.locator('[data-part="context"]');
    await expect(context.locator("strong", { hasText: /^one hour$/ })).toHaveCount(1);
    await expect(context).toContainText("<script>window.__xss = 1</script>");
    await expect(context.locator("li")).toHaveCount(2);
    await expect(context.locator('a[href="https://docs.example/runbook"]')).toBeVisible();
    await expect(page.locator('a[href^="javascript:" i]')).toHaveCount(0);
    await expect(
      page.locator("[data-part='window-dialog'] img, [data-part='window-dialog'] script"),
    ).toHaveCount(0);

    // The thread: the last six entries, then Earlier shows the rest, first the line that says who
    // made the task. A note to agents says so.
    const entries = body.locator("[data-entry]");
    await expect(entries).toHaveCount(6);
    await body.locator('[data-part="earlier"]').click();
    await expect(entries).toHaveCount(9);
    await expect(entries.first()).toHaveAttribute("data-entry", "change");
    await expect(entries.first()).toContainText("created this task");
    await expect(body.locator('[data-entry="note"]')).toContainText("to agents");
    await expect(body.locator('[data-entry="log"]').first()).toContainText("evidence");

    // The chips, each its value without a label: status, priority, effort, date, folder.
    const chips = body.getByRole("group", { name: "Facts" }).locator(":scope > *");
    await expect(chips).toHaveCount(5);
    await expect(chips.nth(0)).toHaveAttribute("data-part", "status");
    await expect(chip(body, "status")).toHaveText("Open");
    await expect(chip(body, "status")).toHaveAccessibleName("Status, Open");
    await expect(chip(body, "priority")).toHaveText("P1");
    await expect(chip(body, "effort")).toHaveText("M");
    await expect(chip(body, "due")).not.toHaveText("No date");
    await expect(chips.nth(4)).toHaveAttribute("data-part", "place");
    // No date the task was made, and no Project: the path says where it is.
    await expect(body.getByRole("definition")).toHaveCount(0);

    // The row under the window keeps its own controls: it does not grow.
    const row = page.locator(`main li[data-task="${ref}"]`);
    await expect(row.locator('[data-part="star"]')).toBeAttached();
    await expect(row.locator('[data-part="collapse"]')).toHaveCount(0);

    // No fact string twice.
    const shown = await shownFacts(body);
    expect(shown.length).toBeGreaterThan(15);
    const twice = shown.filter((text, i) => shown.indexOf(text) !== i);
    expect(twice).toEqual([]);

    // A new entry lands in the open thread without a reload.
    const text = `Fixed in the export path (${tag}).`;
    await world.agentLog(world.mira.id, ref, text);
    await expect(body.locator('[data-part="entry-text"]', { hasText: text })).toBeVisible({
      timeout: SLOW_MS,
    });

    // Closed, the row's own button opens the project's folder.
    await body.locator('[data-part="window-close"]').click();
    await expect(body).toBeHidden();
    await expect(row.locator('[data-part="folder"]')).toHaveAccessibleName("Open folder");

    expect(await page.evaluate(() => (window as unknown as { __xss: number }).__xss)).toBe(0);
    expect(await violations(page)).toEqual([]);
  });
});

test.describe("[A7.3.12.m5-06.e2e.task-links] A link to a task in each lifecycle opens its window", () => {
  test("Inbox, a status view, the area view, Completed for a done task, and an unknown task; a reload, Back and Forward", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const space = world.mira.id;
    const inbox = await addTask(world, { title: `Call the landlord (${tag})`, inbox: true });
    const blocked = await addTask(world, {
      title: `New product photos (${tag})`,
      status: "blocked",
      blocked_on: "Tom",
      inbox: false,
    });
    const area = await addTask(world, {
      title: `Renew the clinic certificate (${tag})`,
      under: "home",
    });
    const done = await addTask(world, { title: `Fix DST bug in reports (${tag})`, under: "lumen" });
    await world.op(space, "task.finish", {
      task: done,
      outcome: `Reports convert from UTC with the clinic's zone ID (${tag}).`,
      base: await asOf(world, done),
    });
    await watchViolations(page);
    await signIn(page, world, `/s/${space}/today`);
    await showsSpace(page, world.mira.name);

    const opens = async (ref: string, path: RegExp, current: string) => {
      await page.goto(`${world.origin}/s/${space}/task/${ref}`);
      await expect(page).toHaveURL(path, { timeout: SLOW_MS });
      await expect(taskWindow(page, ref)).toBeVisible({ timeout: SLOW_MS });
      await expect(page.locator('nav a[aria-current="page"]').first()).toContainText(current);
    };
    await opens(inbox, new RegExp(`/s/${space}/inbox\\?task=${inbox}$`), "Inbox");
    await opens(blocked, new RegExp(`/s/${space}/blocked\\?task=${blocked}$`), "Blocked");
    await opens(area, new RegExp(`/s/${space}/project/[a-z0-9_]+\\?task=${area}$`), "Home");

    // A completed task: Completed, its outcome, checked off.
    await opens(done, new RegExp(`/s/${space}/completed\\?task=${done}$`), "Completed");
    const dialog = taskWindow(page, done);
    await expect(dialog.locator('[data-part="outcome"]')).toContainText(
      `Reports convert from UTC with the clinic's zone ID (${tag}).`,
    );
    await expect(dialog.locator('[data-part="lifecycle"]')).toHaveText("Status, Checked off");
    // A reload shows it again over its view.
    await page.reload();
    await expect(dialog).toBeVisible({ timeout: SLOW_MS });
    // Back closes it, over the view the link put under it; Forward opens it again.
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/s/${space}/completed$`));
    await expect(dialog).toBeHidden();
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`/s/${space}/completed\\?task=${done}$`));
    await expect(dialog).toBeVisible({ timeout: SLOW_MS });
    // Close goes back to the view.
    await dialog.locator('[data-part="window-close"]').click();
    await expect(page).toHaveURL(new RegExp(`/s/${space}/completed$`));
    await expect(dialog).toBeHidden();

    // A task that is not in the space: the landing view, and the toast says so.
    await page.goto(`${world.origin}/s/${space}/task/M-999999`);
    await expect(page).toHaveURL(new RegExp(`/s/${space}/today$`), { timeout: SLOW_MS });
    await expect(
      page.getByRole("status").filter({ hasText: "This task no longer exists." }),
    ).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });
});

test.describe("[A7.3.12.m5-06.e2e.keyboard] The task's window by keyboard alone", () => {
  test("Enter opens it with focus on its heading, Tab stays in it, Escape closes it to the row, Forward opens it again, F2 renames, the list keys move on", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const space = world.mira.id;
    const ref = await addTask(world, {
      title: `Book the moving van (${tag})`,
      under: "home",
      sources: [{ kind: "web", title: "Van rental", url: "https://vans.example/booking" }],
    });
    // Another task in the same group, so the list's keys have a row to move to.
    await addTask(world, { title: `Return the van keys (${tag})`, under: "home" });
    await signIn(page, world, `/s/${space}/today`);
    await showsSpace(page, world.mira.name);
    // The Home area lists the task (Today lists only what it selects).
    await page
      .getByRole("navigation")
      .getByRole("link", { name: /^Home, / })
      .click();
    await expect(page).toHaveURL(new RegExp(`/s/${space}/project/[a-z0-9_]+$`));
    const view = page.url().replace(world.origin, "");
    const row = page.locator(`main li[data-task="${ref}"]`);
    const title = row.locator('[data-part="title"]');
    const dialog = taskWindow(page, ref);
    await title.focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-part="window-heading"]')).toBeFocused();
    await expect(page).toHaveURL(`${world.origin}${view}?task=${ref}`);

    // Tab walks the window and stays in it: its title, the brief's Add, the chips, the
    // description's Add, its source, the composer, the paperclip, the strip (one stop: the arrows
    // walk it from Note to Run), then the header's reference, its tools, its menu and Close, and round again.
    // The description's Add comes with the task's detail, so the walk starts once it is there.
    await expect(dialog.locator('[data-part="add-context"]')).toBeVisible();
    const active = () =>
      page.evaluate(() => {
        const e = document.activeElement;
        if (e === null) return "";
        const inside = e.closest('[data-part="window-dialog"]') !== null ? "" : "outside:";
        return `${inside}${e.tagName.toLowerCase()}:${e.getAttribute("data-part") ?? e.textContent.trim()}`;
      });
    const reached: string[] = [];
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press("Tab");
      reached.push(await active());
      if (reached.at(-1) === "button:window-close") break;
    }
    expect(reached.filter((stop) => stop.startsWith("outside:"))).toEqual([]);
    expect(reached).toContain("button:window-title");
    expect(reached).toContain("button:add-summary");
    expect(reached).toContain("button:add-context");
    expect(reached).toContain("button:status");
    expect(reached).toContain("a:Van rental");
    const composer = reached.indexOf("div:composer");
    // After the field, the paperclip, then the bar's tools: one stop, on the agent chip.
    expect(reached.slice(composer + 1, composer + 3)).toEqual(["button:attach", "button:agent"]);
    expect(reached.indexOf("a:Van rental")).toBeLessThan(composer);
    expect(reached.indexOf("button:open")).toBeGreaterThan(reached.indexOf("button:area"));
    expect(reached.indexOf("button:copy")).toBeGreaterThan(reached.indexOf("button:open"));
    expect(reached.at(-1)).toBe("button:window-close");
    for (let i = 0; i < 40 && (await active()) !== "button:agent"; i += 1) {
      await page.keyboard.press("Shift+Tab");
    }
    for (let i = 0; i < 6 && (await active()) !== "button:run"; i += 1) {
      await page.keyboard.press("ArrowRight");
    }
    expect(await active()).toBe("button:run");

    // Escape from inside the window closes it and puts focus back on the row's title.
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(title).toBeFocused();
    await expect(page).toHaveURL(`${world.origin}${view}`);
    await page.goForward();
    await expect(dialog).toBeVisible({ timeout: SLOW_MS });
    await page.goBack();
    await expect(dialog).toBeHidden();

    // F2 on the row opens the window with the title's editor; Enter saves it, and focus returns
    // to the title.
    await title.focus();
    await page.keyboard.press("F2");
    const field = dialog.getByRole("textbox", { name: "Title" });
    await expect(field).toBeFocused();
    // Keys typed into the field stay there: j is a letter here, not a move.
    await page.keyboard.press(LINE_END);
    await page.keyboard.type(", just the jump seats");
    // The save is still on its way when the page reloads: it arrives all the same. WebKit drops a
    // request Playwright holds before it leaves the page, so there only its answer is held.
    const release = await hold(page, "task.update", tag === "webkit" ? "answer" : "call");
    await page.keyboard.press("Enter");
    const heading = dialog.locator('[data-part="window-title"]');
    await expect(heading).toHaveText(`Book the moving van (${tag}), just the jump seats`);
    await expect(heading).toBeFocused();
    await page.reload();
    await release().catch(() => undefined);
    await expect(heading).toHaveText(`Book the moving van (${tag}), just the jump seats`, {
      timeout: SLOW_MS,
    });
    // Escape in the editor keeps the old title and the window.
    await heading.click();
    await page.keyboard.type("Not this");
    await page.keyboard.press("Escape");
    await expect(heading).toHaveText(`Book the moving van (${tag}), just the jump seats`);
    await expect(dialog).toBeVisible();
    await expect(heading).toBeFocused();
    // The next Escape closes the window. The list's keys move on from the row's title: Home goes
    // to the list's first row, End to its last. The group holds another task, so one of them is
    // another row.
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(title).toBeFocused();
    await page.keyboard.press("Home");
    if (await title.evaluate((element) => element === document.activeElement)) {
      await page.keyboard.press("End");
    }
    await expect(title).not.toBeFocused();
    await expect(page.locator("[data-list] [data-part='title']:focus")).toHaveCount(1);
  });
});

/** A project of its own with these tasks: its address and the tasks' references, as added. */
async function projectOf(
  world: World,
  name: string,
  titles: readonly string[],
): Promise<{ address: string; refs: string[] }> {
  await world.op(world.mira.id, "group.manage", { action: "create", path: name });
  const added = (await world.op(world.mira.id, "task.add", {
    tasks: titles.map((title) => ({ title, under: name })),
  })) as Added;
  const { projects } = (await world.op(world.mira.id, "group.manage", { action: "list" })) as {
    projects: { id: string; path: string }[];
  };
  const id = projects.find((p) => p.path === name)?.id;
  if (id === undefined) throw new Error(`no project ${name}`);
  return { address: `/s/${world.mira.id}/project/${id}`, refs: added.tasks.map((t) => t.ref) };
}

test.describe("[A7.3.12.m5-06.e2e.walk] The window walks the list beneath it", () => {
  test("the arrows and j and k follow the list's order, an end goes no further, a checked-off task keeps the place, j in a field is a letter, words typed stay, Back closes the window after a walk, and a task the list does not show has no arrows", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const elsewhere = await addTask(world, {
      title: `Measure the hallway (${tag})`,
      under: "home",
    });
    const { address } = await projectOf(world, `Walk ${tag}`, [
      `Pack the books (${tag})`,
      `Label the boxes (${tag})`,
      `Cancel the internet (${tag})`,
      `Forward the mail (${tag})`,
    ]);
    const rows = page.locator("main li[data-task]");
    await signIn(page, world, address);
    await showsSpace(page, world.mira.name);
    await expect(rows).toHaveCount(4, { timeout: SLOW_MS });
    // The list as it shows is the order the window walks.
    const order = await rows.evaluateAll((all) => all.map((row) => row.getAttribute("data-task")));
    const [first = "", second = "", third = "", last = ""] = order.map((ref) => ref ?? "");
    const previous = (ref: string) =>
      taskWindow(page, ref).locator('[data-part="window-previous"]');
    const next = (ref: string) => taskWindow(page, ref).locator('[data-part="window-next"]');
    const at = async (ref: string) => {
      await expect(taskWindow(page, ref)).toBeVisible({ timeout: SLOW_MS });
      await expect(page).toHaveURL(`${world.origin}${address}?task=${ref}`);
    };

    // The first task: no way up, a way down.
    await page.locator(`main li[data-task="${first}"] [data-part="title"]`).click();
    await at(first);
    await expect(previous(first)).toBeDisabled();
    await expect(next(first)).toBeEnabled();
    await expect(next(first)).toHaveAttribute("data-tip", "Next task · j");
    const entries = await page.evaluate(() => window.history.length);

    // The arrow, then j, then k: down and up the list.
    await next(first).click();
    await at(second);
    await page.keyboard.press("j");
    await at(third);
    await page.keyboard.press("k");
    await at(second);

    // In a field j and k are letters; what is typed stays with its task through a walk.
    const field = promptField(taskWindow(page, second));
    await field.click();
    await page.keyboard.type("jk");
    await expectWords(field, "jk");
    await at(second);
    await next(second).click();
    await at(third);
    await page.keyboard.press("k");
    await at(second);
    await expectWords(promptField(taskWindow(page, second)), "jk");

    // A task checked off in its window leaves the list; the place holds: down is the row that
    // followed it, and up passes over it once it has gone.
    await page.keyboard.press("j");
    await at(third);
    await taskWindow(page, third).locator('[data-part="check"]').click();
    await expect(rows).toHaveCount(3, { timeout: SLOW_MS });
    await page.keyboard.press("j");
    await at(last);
    await expect(next(last)).toBeDisabled();
    await page.keyboard.press("j");
    await at(last);
    await page.keyboard.press("k");
    await at(second);
    await page.keyboard.press("j");
    await at(last);

    // The walk took no place in the history: Back closes the window, and focus is on the row the
    // walk ended on.
    expect(await page.evaluate(() => window.history.length)).toBe(entries);
    await page.goBack();
    await expect(taskWindow(page, last)).toBeHidden();
    await expect(page).toHaveURL(`${world.origin}${address}`);
    await expect(page.locator(`main li[data-task="${last}"] [data-part="title"]`)).toBeFocused();

    // Agents kept in the side panel beside the list: the window still walks the main list, and
    // again once the panel is hidden.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('nav a[data-view="agents"]').click({ modifiers: ["ControlOrMeta"] });
    await expect(page.locator('aside[data-panel] [data-part="panel-view"]')).toBeVisible({
      timeout: SLOW_MS,
    });
    await page.locator(`main li[data-task="${first}"] [data-part="title"]`).click();
    await at(first);
    await expect(next(first)).toBeEnabled();
    await page.keyboard.press("j");
    await at(second);
    await page.keyboard.press("Escape");
    await expect(taskWindow(page, second)).toBeHidden();
    await page.keyboard.press("ControlOrMeta+Alt+b");
    await expect(page.locator("aside[data-panel]")).toBeHidden();
    await page.locator(`main li[data-task="${first}"] [data-part="title"]`).click();
    await at(first);
    await page.keyboard.press("j");
    await at(second);

    // A task the list beneath does not show (another project's, its address kept from before):
    // no arrows, and j stays where it is.
    await page.goto(`${world.origin}${address}?task=${elsewhere}`);
    await at(elsewhere);
    await expect(taskWindow(page, elsewhere).locator('[data-part="window-walk"]')).toHaveCount(0);
    await page.keyboard.press("j");
    await at(elsewhere);
  });

  test("screens: the arrows at the first task, the last and a task the list does not show, in Sumi and Washi at 1,440 px and 390 px", async ({
    browser,
    world,
  }) => {
    test.skip(!pictures(), "pictures are Chromium's");
    const tag = "screens";
    const elsewhere = await addTask(world, {
      title: `Measure the hallway (${tag})`,
      under: "home",
    });
    const { address } = await projectOf(world, `Moving day`, [
      `Pack the books (${tag})`,
      `Label the boxes (${tag})`,
      `Forward the mail (${tag})`,
    ]);
    await eachTheme(world, async (theme) => {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        await signIn(page, world, address);
        await showsSpace(page, world.mira.name);
        const rows = page.locator("main li[data-task]");
        await expect(rows).toHaveCount(3, { timeout: SLOW_MS });
        const order = await rows.evaluateAll((all) => all.map((row) => row.dataset["task"] ?? ""));
        const shot = async (ref: string, name: string) => {
          await page.goto(`${world.origin}${address}?task=${ref}`);
          const dialog = taskWindow(page, ref);
          await expect(dialog).toBeVisible({ timeout: SLOW_MS });
          await threadDrawn(dialog);
          for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
            await picture(page, `walk-${name}-${theme}-${String(width)}.png`);
          }
          await page.setViewportSize({ width: 1440, height: 900 });
        };
        await shot(order[0] ?? "", "first");
        await shot(order[2] ?? "", "last");
        await shot(elsewhere, "unlisted");
      } finally {
        await context.close();
      }
    });
  });
});

test.describe("[A7.3.12.m5-06.e2e.screens] The task's window in both themes: screenshots and axe", () => {
  test("Sumi and Washi at 1,440 px and 390 px, axe clean in the window, nothing sideways at 390 px", async ({
    browser,
    world,
  }) => {
    const tag = `${test.info().project.name}-screens`;
    const { ref } = await richTask(world, tag);
    // Steps under it, one of them done.
    await world.op(world.mira.id, "task.add", {
      tasks: [
        { title: `Export the clinic's bookings (${tag})`, under: ref },
        { title: `Compare the two exports (${tag})`, under: ref },
      ],
    });
    // A finished task with its outcome.
    const done = await addTask(world, { title: `Send the DST note (${tag})`, under: "lumen" });
    await world.op(world.mira.id, "task.finish", {
      task: done,
      outcome: `Sent to the clinic with the corrected times (${tag}).`,
      base: await asOf(world, done),
    });
    await eachTheme(world, async (theme) => {
      // axe runs its own script in the page: a context of its own without the page's CSP.
      const context = await browser.newContext({
        bypassCSP: true,
        viewport: { width: 1440, height: 900 },
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        // A task link: the sign-in's route is a path, and the route lands on the host view.
        await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
        await showsSpace(page, world.mira.name);
        const dialog = taskWindow(page, ref);
        await expect(dialog.locator("[data-entry]").first()).toBeVisible({ timeout: SLOW_MS });
        await picture(page, `window-${theme}-1440.png`);

        expect(await axeFound(page, ['[data-part="window-dialog"]']), `axe in ${theme}`).toEqual(
          [],
        );

        await page.setViewportSize({ width: 390, height: 844 });
        const sideways = await page.evaluate(() => {
          const frame = document.querySelector('[data-part="window-dialog"]');
          return (
            document.documentElement.scrollWidth - document.documentElement.clientWidth ||
            (frame === null ? 0 : frame.scrollWidth - frame.clientWidth)
          );
        });
        expect(sideways, "horizontal scroll at 390 px").toBeLessThanOrEqual(0);
        // The header names the nearest project whole.
        const nearest = dialog
          .locator('[data-part="window-path"] [data-part="project-open"]')
          .last();
        await expect(nearest).toBeVisible();
        expect(await nearest.evaluate((link) => link.scrollWidth <= link.clientWidth)).toBe(true);
        await picture(page, `window-${theme}-390.png`);

        // A finished task: its outcome, and Reopen where its status was.
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(`${world.origin}/s/${world.mira.id}/task/${done}`);
        const finished = taskWindow(page, done);
        await expect(finished.locator('[data-part="outcome"]')).toBeVisible({ timeout: SLOW_MS });
        await expect(finished.locator('[data-part="reopen"]')).toBeVisible();
        await picture(page, `window-finished-${theme}-1440.png`);
        await page.setViewportSize({ width: 390, height: 844 });
        await picture(page, `window-finished-${theme}-390.png`);
      } finally {
        await context.close();
      }
    });
  });
});

test.describe("[A7.3.12.m5-06.e2e.settled] A task's window stays put when its detail arrives, and the list never moves", () => {
  test("after a reload and after a click on the row, at 1,440 px and 390 px, with the list's end in view: no link or button drawn before the window's reads moves when they arrive, the list's scroll and the row's place hold through opening and closing, and Move to Trash then lands", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    await world.op(world.mira.id, "task.add", {
      tasks: Array.from({ length: 15 }, (_, i) => ({
        title: `Water the plants, round ${String(i)} (${tag})`,
        under: "home",
      })),
    });
    // A description and a source, which the window's read brings.
    const ref = await addTask(world, {
      title: `Book the hall (${tag})`,
      under: "home",
      description: "The hall takes bookings by phone.\n\nAsk for the small room first.",
      sources: [
        { kind: "email", title: "Hall prices for spring", url: "https://mail.example/m/2" },
      ],
    });
    const row = page.locator(`main li[data-task="${ref}"]`);
    const title = row.locator('[data-part="title"]');
    const dialog = taskWindow(page, ref);
    for (const width of [1440, 390]) {
      for (const how of ["reload", "click"] as const) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
        await showsSpace(page, world.mira.name);
        await page.setViewportSize({ width, height: 900 });
        await expect(dialog).toBeVisible({ timeout: SLOW_MS });
        await dialog.locator('[data-part="window-close"]').click();
        await expect(dialog).toBeHidden();
        // The list's end in view: what follows the list is on screen too.
        await page.evaluate(() => {
          window.scrollTo(0, document.documentElement.scrollHeight);
        });
        const before = await placeOf(page, ref);
        expect(before.scroll, `the page scrolls at ${String(width)} px`).toBeGreaterThan(0);
        const release = await hold(page, "task.get");
        if (how === "reload") {
          await page.goForward();
          await page.reload();
        } else {
          await title.click();
        }
        await expect(dialog).toBeVisible({ timeout: SLOW_MS });
        const moved = await drawnNow(dialog);
        await release();
        await threadDrawn(dialog);
        await expect(dialog.locator('[data-part="source"]')).toBeVisible();
        expect(await moved(), `${how} at ${String(width)} px`).toEqual([]);
        if (how === "click") {
          expect(await placeOf(page, ref), `opened by a click at ${String(width)} px`).toEqual(
            before,
          );
          await page.keyboard.press("Escape");
          await expect(dialog).toBeHidden();
          await expect(title).toBeFocused();
          expect(await placeOf(page, ref), `closed at ${String(width)} px`).toEqual(before);
        }
      }
    }
    // Move to Trash is in the window's menu: the window stays, and says where the task is.
    await page.setViewportSize({ width: 1440, height: 900 });
    await title.click();
    await dialog.locator('[data-part="window-menu"]').click();
    await page.locator('[data-part="move-to-trash"]').click();
    await expect(dialog.locator('[data-part="in-trash"]')).toBeVisible({ timeout: SLOW_MS });
  });
});

test.describe("[A7.3.12.m5-06.e2e.outside] A click on the dimmed view while words are typed keeps the window", () => {
  test("a subtask's title, a rename and the composer each keep the window and their words; a click with nothing typed closes it", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const ref = await addTask(world, { title: `Paint the fence (${tag})`, under: "home" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
    await showsSpace(page, world.mira.name);
    const dialog = taskWindow(page, ref);
    await expect(dialog).toBeVisible({ timeout: SLOW_MS });
    // Left of the window, over the dimmed side menu.
    const outside = () => page.mouse.click(80, 700);

    await dialog.locator('[data-part="step-add"]').click();
    const step = dialog.getByRole("textbox", { name: `New subtask of Paint the fence (${tag})` });
    await step.fill("Buy the brushes");
    await outside();
    await expect(dialog).toBeVisible();
    await expect(step).toHaveValue("Buy the brushes");
    await step.press("Escape");

    await dialog.locator('[data-part="window-title"]').click();
    const rename = dialog.getByRole("textbox", { name: "Title" });
    await rename.press(LINE_END);
    await rename.pressSequentially(", twice");
    // Leaving the title's field saves it, as anywhere else.
    await outside();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-part="window-title"]')).toHaveText(
      `Paint the fence (${tag}), twice`,
    );

    const composer = promptField(dialog);
    await composer.fill("Ask about the weather first");
    await outside();
    await expect(dialog).toBeVisible();
    await expectWords(composer, "Ask about the weather first");
    await composer.fill("");

    // With no field holding the keys, the same click closes the window.
    await dialog.locator('[data-part="window-heading"]').focus();
    await outside();
    await expect(dialog).toHaveCount(0);
  });
});

test.describe("[A7.3.12.m5-06.e2e.escape] One Escape closes the window, whatever stands over it", () => {
  test("with a tip the mouse brought while an Open is on its way and once it runs, with a toast showing, and with the focus lost to the page; the new task's window too", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const ref = await addTask(world, { title: `Book the ferry (${tag})`, inbox: true });
    world.hold(ref);
    await page.setViewportSize({ width: 1440, height: 900 });
    const dialog = await openTask(page, world, ref);
    const strip = dialog.getByRole("toolbar");
    const tools = dialog.locator('[data-part="window-tools"]');
    const tip = page.getByRole("tooltip", { includeHidden: true });
    const again = async () => {
      await page.goForward();
      await expect(dialog).toBeVisible();
    };

    // The Open is on its way.
    const release = await hold(page, "launch.open");
    const open = tools.getByRole("button", { name: `Open in ${FAKE_INSTANCE.label}` });
    await open.click();
    await expect(open).toBeDisabled();
    // Meanwhile the mouse rests on Run in the strip: its tip shows.
    await strip.getByRole("button", { name: `Run with ${FAKE_INSTANCE.label}` }).hover();
    await expect(tip).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(tip).toBeHidden();
    await release();

    // It runs, and the tip of Open another shows.
    await again();
    const another = tools.getByRole("button", { name: `Open another in ${FAKE_INSTANCE.label}` });
    await expect(another).toBeVisible({ timeout: SLOW_MS });
    await another.hover();
    await expect(tip).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // A toast shows.
    await again();
    await dialog.locator('[data-part="window-menu"]').click();
    await page.locator('[data-part="copy-link"]').click();
    await expect(page.locator('[data-part="toast-text"]')).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // The focus left for the page itself.
    await again();
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    world.release(ref);

    // The new task's window the same: over a tip, and with the focus lost to the page.
    const fresh = page.locator('[data-part="window-dialog"][data-ref="new"]');
    await page.locator('[data-part="top-new"]').click();
    await fresh.locator('[data-part="new-title"]').fill("Pack the ferry tickets");
    await fresh.locator('[data-part="window-close"]').hover();
    await expect(tip).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(fresh).toHaveCount(0);
    await page.locator('[data-part="top-new"]').click();
    await expect(fresh.locator('[data-part="new-title"]')).toHaveValue("Pack the ferry tickets");
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    await page.keyboard.press("Escape");
    await expect(fresh).toHaveCount(0);
  });
});

test.describe("[A7.3.12.m5-06.e2e.fold] The description's More stands exactly when words are cut", () => {
  test("ten lines show whole without More; an agent's eleventh brings it, ten again take it away, and a window narrow enough to wrap a line brings it back; opened and then cut short, neither More nor Less stands", async ({
    page,
    world,
  }) => {
    // Ten lines, two of them drawn a little taller by their inline code, and in Firefox each by
    // its bullet: none is hidden, so nothing folds.
    const rows = Array.from({ length: 10 }, (_, i) =>
      i % 5 === 0 ? `- Row ${String(i + 1)} keeps \`id\`` : `- Row ${String(i + 1)}`,
    );
    const ref = await addTask(world, {
      title: `Check the export's rows (${test.info().project.name})`,
      inbox: true,
      description: rows.join("\n"),
    });
    const write = async (lines: readonly string[]) =>
      world.op(
        world.mira.id,
        "task.update",
        {
          task: ref,
          description: { mode: "replace", text: lines.join("\n") },
          base: await asOf(world, ref),
        },
        "agent",
      );
    await page.setViewportSize({ width: 1440, height: 900 });
    const context = (await openTask(page, world, ref)).locator('[data-part="context"]');
    const more = context.getByRole("button", { name: "More" });
    await expect(context).toContainText("Row 10");
    await expect(more).toHaveCount(0);

    await write([...rows, "- Row 11"]);
    await expect(more).toBeVisible({ timeout: SLOW_MS });

    const wide = "- Row 10 names every column the export keeps, in the order it keeps them";
    await write([...rows.slice(0, 9), wide]);
    await expect(context).toContainText("in the order it keeps them", { timeout: SLOW_MS });
    await expect(more).toHaveCount(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(more).toBeVisible();

    // Opened, then cut short: nothing is folded, so neither More nor Less stands under it.
    await more.click();
    const less = context.getByRole("button", { name: "Less" });
    await expect(less).toBeVisible();
    await write(rows.slice(0, 2));
    await expect(context).not.toContainText("Row 10", { timeout: SLOW_MS });
    await expect(less).toHaveCount(0);
    await expect(more).toHaveCount(0);
  });

  test("a folded text ends on a whole line, also with paragraphs, a list and inline code", async ({
    page,
    world,
  }) => {
    // Nine lines with four breaks between paragraphs above the ninth: ten line heights end inside
    // it, in every browser.
    const text = [
      "The export dialog refuses every file over ten megabytes.",
      "Steps: open the dialog, pick a large file, press Export.",
      "- the server's limit in `export.toml`\n- the dialog's words\n- the log\n- the retry",
      "The log shows an answer of `413` within a second.",
      "Raise the limit, or say it in the dialog.  \nThe second is cheaper, and it can ship this week.",
      "A paragraph after the fold.",
      "And the last.",
    ].join("\n\n");
    const ref = await addTask(world, {
      title: `Fold the export's notes (${test.info().project.name})`,
      inbox: true,
      description: text,
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    const context = (await openTask(page, world, ref)).locator('[data-part="context"]');
    const fold = context.locator('[data-clamped="true"]');
    await expect(fold).toBeVisible({ timeout: SLOW_MS });
    // Each line of the words against the fold's end: none crosses it, and the last shown ends just
    // above it, its letters a few pixels inside its line's box.
    const ends = () =>
      fold.evaluate((box) => {
        const bottom = box.getBoundingClientRect().bottom;
        const range = document.createRange();
        const lines: DOMRect[] = [];
        const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          range.selectNodeContents(node);
          lines.push(...[...range.getClientRects()].filter((line) => line.height > 0));
        }
        return {
          crossing: lines.filter((line) => line.top < bottom - 0.5 && line.bottom > bottom + 0.5)
            .length,
          last: lines.some((line) => line.bottom <= bottom + 0.5 && bottom - line.bottom < 4),
        };
      });
    await expect.poll(ends).toEqual({ crossing: 0, last: true });
  });
});

// Run from the page, in Chromium and Firefox against the real service process with fixture
// data: the fake Codex (fake-codex.ts) replays a real `codex app-server` recording as the
// instance's program, in the case each test picks. No real agent program is started.
//
// Verify line: Run with and without words, from the prompt bar and with Ctrl+Enter; the run in
// the task's thread while it works, its answer (a long one folded), a question that needs the
// person, a failure in the agent's own words; Stop while it works; a queued run and why it waits;
// a refusal at the start that keeps the words; a reload and a second tab show the same run; the
// row's marker and the Agents view.
import { mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Locator, type Page, type Route } from "@playwright/test";
import { FAKE_QUESTION, FAKE_SIGNED_OUT } from "./codex-cases.ts";
import { test } from "./fixture.ts";
import {
  eachTheme,
  answerOf,
  taskWindow,
  axeFound,
  threadDrawn,
  picture,
  modOf,
  openTask,
  promptField,
  showsSpace,
  signIn,
  violations,
  watchViolations,
  expectWords,
  splitFacts,
} from "./page.ts";
import { CODEX_INSTANCE, CODEX_OTHER, SLOW_MS, type World } from "./world.ts";

const OTHER_LABEL = CODEX_OTHER.label;

/** What a run asks for when the person typed nothing (the service's runs/agent.ts). */
const WORK_ON_IT = "Work on this task until it is done, then reply with what you did.";

interface Added {
  readonly tasks: readonly { readonly ref: string }[];
}

async function addTask(world: World, title: string): Promise<string> {
  const tag = test.info().project.name;
  const added = (await world.op(world.mira.id, "task.add", {
    tasks: [{ title: `${title} (${tag})`, under: "home" }],
  })) as Added;
  const ref = added.tasks[0]?.ref;
  if (ref === undefined) throw new Error("the task was not added");
  return ref;
}

const rowOf = (page: Page, ref: string) => page.locator(`main li[data-task="${ref}"]`);
const composerOf = (page: Page, ref: string) => promptField(taskWindow(page, ref));
const stripOf = (page: Page, ref: string) =>
  taskWindow(page, ref).getByRole("toolbar", { name: "Act on this task" });
const runButton = (page: Page, ref: string) =>
  stripOf(page, ref).getByRole("button", { name: `Run with ${CODEX_INSTANCE.label}` });
const runsOf = (page: Page, ref: string) => taskWindow(page, ref).locator('[data-entry="run"]');
const stateOf = (entry: Locator) => entry.locator('[data-part="run-state"]');
const markerOf = (page: Page, ref: string) =>
  rowOf(page, ref).locator("[data-row-line] > span").first();
const toast = (page: Page) => page.locator('[data-part="toast-text"]');

/**
 * How an entry's head (who, how it runs, when) wraps: on how many lines, and the facts whose dot
 * starts a line. A missing head fails.
 */
const headOf = (entry: Locator) =>
  entry.evaluate((item) => {
    const head = item.querySelector(":scope > div > div:first-child");
    if (head === null) throw new Error("the entry has no head");
    const tops = new Set(
      [...head.children].flatMap((fact) =>
        [...fact.getClientRects()].map((rect) => Math.round(rect.top)),
      ),
    );
    return { lines: tops.size };
  });

/**
 * Pictures of the page at 1,440 and 390 px, `at` bringing the part into view at each width; in
 * each theme when `world` is given.
 */
async function runPictures(
  page: Page,
  name: string,
  at: () => Promise<void>,
  world?: World,
): Promise<void> {
  const take = async (theme: string) => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await at();
      await picture(page, `${name}${theme}-${String(width)}.png`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  if (world === undefined) await take("");
  else await eachTheme(world, (theme) => take(`-${theme}`));
}

test.describe("[M6.page.e2e.run] Run from the page, with and without words, and read the answer", () => {
  test("Run without words works on the task; Ctrl+Enter runs with the words, which clear once queued; the answer is the agent's text, a long one folded", async ({
    page,
    runs: world,
  }) => {
    await watchViolations(page);
    const ref = await addTask(world, "Check the portal's appointment times");
    world.codex(ref, ["answer", "answer", "long", "answer", "answer"]);
    await openTask(page, world, ref);

    // The task has no folder: Run says it works in the space's work folder, as Open does.
    const run = runButton(page, ref);
    await expect(run).toHaveAttribute("aria-description", /work folder/u);
    const mod = await modOf(page);
    await expect(run).toHaveAttribute("aria-keyshortcuts", `${mod}+Enter`);
    await run.click();
    const first = runsOf(page, ref).nth(0);
    await expect(first.locator('[data-part="run-asked"]')).toHaveText(
      "You asked it to work on the task.",
    );
    await expect(stateOf(first)).toContainText("Done.", { timeout: SLOW_MS });
    await expect(first.locator('[data-part="run-said"]')).toContainText(
      "Checked the portal's appointment times.",
    );
    await expect(first.locator('[data-part="run-said"]')).toContainText(`Asked: ${WORK_ON_IT}`);
    // The agent's list is Markdown, rendered as the thread renders text.
    await expect(first.locator('[data-part="run-said"] li').first()).toHaveText(
      "They match since Sunday.",
    );
    // Nine lines, six drawn a little taller by their inline code: nothing is hidden, so no More.
    await expect(first.locator('[data-part="run-said"] li')).toHaveCount(7);
    await expect(first.getByRole("button", { name: "More" })).toHaveCount(0);

    // With words, from the keyboard: the field clears once the service queued the run.
    const composer = composerOf(page, ref);
    await composer.fill("Compare them with last week's");
    await composer.press(`${mod}+Enter`);
    await expectWords(composer, "", { timeout: SLOW_MS });
    const second = runsOf(page, ref).nth(1);
    await expect(second.locator('[data-part="run-asked"]')).toHaveText(
      "You asked: Compare them with last week's",
    );
    await expect(stateOf(second)).toContainText("Done.", { timeout: SLOW_MS });
    await expect(second.locator('[data-part="run-said"]')).toContainText(
      "Asked: Compare them with last week's",
    );

    // A long answer is folded at ten lines until More.
    await run.click();
    const third = runsOf(page, ref).nth(2);
    await expect(stateOf(third)).toContainText("Done.", { timeout: SLOW_MS });
    const said = third.locator('[data-part="run-said"]');
    await expect(said).toHaveAttribute("data-clamped", "true");
    await expect(said.locator("li").first()).toHaveText("Checked part 1.");
    const more = third.getByRole("button", { name: "More" });
    await more.click();
    await expect(said).toHaveAttribute("data-clamped", "false");
    await expect(said.locator("li")).toHaveCount(80);
    await said.locator("li").last().scrollIntoViewIfNeeded();
    await expect(said.locator("li").last()).toBeInViewport();

    // The person's other agent is one click away, on the chip beside Run; its models stay open
    // beside it, and Escape closes the menu.
    const pick = async (account: string) => {
      await stripOf(page, ref).locator('[data-part="agent"]').click();
      await page
        .getByRole("listbox", { name: "Agents" })
        .getByRole("option", { name: account, exact: true })
        .click();
      await page.keyboard.press("Escape");
      await expect(page.locator('[data-part="agent-menu"]')).toHaveCount(0);
    };
    await pick(OTHER_LABEL.replace(/^.* · /u, ""));
    await expect(runButton(page, ref)).toHaveCount(0);
    await stripOf(page, ref)
      .getByRole("button", { name: `Run with ${OTHER_LABEL}` })
      .click();
    const fourth = runsOf(page, ref).nth(3);
    await expect(fourth).toContainText(OTHER_LABEL);
    await expect(stateOf(fourth)).toContainText("Done.", { timeout: SLOW_MS });
    // The one picked is Run's from then on; picking the first again puts it back, for this task
    // and for the tests after this one, which run in the same space.
    await expect(
      stripOf(page, ref).getByRole("button", { name: `Run with ${OTHER_LABEL}` }),
    ).toBeVisible();
    await pick(CODEX_INSTANCE.label.replace(/^.* · /u, ""));
    await runButton(page, ref).click();
    await expect(stateOf(runsOf(page, ref).nth(4))).toContainText("Done.", { timeout: SLOW_MS });
    await expect(runButton(page, ref)).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });
});

test.describe("[M6.page.run-once] A Run pressed again after a reload is the same Run", () => {
  test("a Run the service took, whose answer a reload lost, pressed again on the words the reload kept, starts one run", async ({
    page,
    runs: world,
  }) => {
    const tag = test.info().project.name;
    const ref = await addTask(world, "Check the guest wifi");
    // The run works until it is stopped: the press again is answered with a run still working.
    // A run that already ended is answered otherwise (the test after this one).
    world.codex(ref, ["hold"]);
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    // What the space last ran with stays on its way: both presses are on Run's default choice.
    await page.route("**/api/v1/launch/busy", async (route) => {
      await released;
      await route.continue().catch(() => undefined);
    });
    // The first Run reaches the service, which queues its run, and its answer is held until the
    // page has reloaded: the page never hears it.
    const sent: string[] = [];
    let recorded: () => void = () => undefined;
    const queued = new Promise<void>((resolve) => {
      recorded = resolve;
    });
    await page.route("**/api/v1/launch/run", async (route) => {
      sent.push((route.request().postDataJSON() as { request_id: string }).request_id);
      const response = await answerOf(route);
      if (sent.length === 1) {
        recorded();
        await released;
      }
      await route.fulfill({ response }).catch(() => undefined);
    });
    await openTask(page, world, ref);
    const composer = composerOf(page, ref);
    const words = `Only the guest network (${tag})`;
    await composer.fill(words);
    await runButton(page, ref).click();
    await queued;
    await page.reload();
    await expectWords(composer, words, { timeout: SLOW_MS });
    await runButton(page, ref).click();
    await expectWords(composer, "", { timeout: SLOW_MS });
    release();
    await page.unrouteAll({ behavior: "wait" });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
    await page.reload();
    const entry = runsOf(page, ref).first();
    await expect(stateOf(entry)).toContainText("is working on it", { timeout: SLOW_MS });
    await expect(runsOf(page, ref)).toHaveCount(1);
    await entry.getByRole("button", { name: /^Stop .*'s run$/u }).click();
    await expect(stateOf(entry)).toContainText(/^Stopped\./u, { timeout: SLOW_MS });
  });

  test("a Run whose answer was lost, pressed again after its run ended and the task was renamed, gives that run back and says so, and the next press starts another", async ({
    page,
    runs: world,
  }) => {
    const tag = test.info().project.name;
    const ref = await addTask(world, "Check the printer queue");
    await openTask(page, world, ref);
    const composer = composerOf(page, ref);
    // The Run reaches the service only after the page reloaded: its answer is lost.
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/v1/launch/run", async (route) => {
      await released;
      const response = await answerOf(route);
      await route.fulfill({ response }).catch(() => undefined);
    });
    const words = `Only the office printer (${tag})`;
    await composer.fill(words);
    await runButton(page, ref).click();
    await page.reload();
    release();
    await page.unrouteAll({ behavior: "wait" });
    await expect(stateOf(runsOf(page, ref).first())).toContainText("Done.", { timeout: SLOW_MS });
    const { as_of } = (await world.op(world.mira.id, "task.get", { task: ref })) as {
      as_of: string;
    };
    await world.op(world.mira.id, "task.update", {
      task: ref,
      set: { title: `Check both printer queues (${tag})` },
      base: as_of,
    });
    await expectWords(composer, words);
    await runButton(page, ref).click();
    // That request was taken before: the page says so, and the words stay for the next press.
    await expect(toast(page)).toHaveText(
      "This request was already taken: its run is in the thread. Press Run again to start a new one.",
      { timeout: SLOW_MS },
    );
    await expectWords(composer, words);
    await expect(runsOf(page, ref)).toHaveCount(1);
    // Pressed again on purpose, it is a second run.
    await runButton(page, ref).click();
    await expectWords(composer, "", { timeout: SLOW_MS });
    await expect(runsOf(page, ref)).toHaveCount(2, { timeout: SLOW_MS });
  });
});

test.describe("[M6.page.e2e.stop] A run while it works: the row, a reload, a second tab and Stop", () => {
  test("a working run shows calmly in the thread, on the row and on Agents, the same after a reload and in a second tab; Stop answers at once and then says what was ended @one-browser", async ({
    page,
    runs: world,
  }) => {
    const ref = await addTask(world, "Watch the nightly export");
    world.codex(ref, ["hold"]);
    await openTask(page, world, ref);
    await runButton(page, ref).click();
    const entry = runsOf(page, ref).first();
    await expect(stateOf(entry)).toContainText(
      `${CODEX_INSTANCE.label} is working on it in the background.`,
      { timeout: SLOW_MS },
    );
    await expect(markerOf(page, ref)).toHaveAttribute("data-kind", "working", { timeout: SLOW_MS });

    // A reload shows the run as the service has it, not as the tab remembered it.
    await page.reload();
    await expect(stateOf(runsOf(page, ref).first())).toContainText("is working on it", {
      timeout: SLOW_MS,
    });
    // So does a second tab.
    const other = await page.context().newPage();
    await openTask(other, world, ref);
    await expect(stateOf(runsOf(other, ref).first())).toContainText("is working on it");
    // Agents names who works on it, under Working, where a finished run says how it ended.
    const agents = await page.context().newPage();
    await signIn(agents, world, `/s/${world.mira.id}/agents`);
    await showsSpace(agents, world.mira.name);
    await expect(
      agents
        .getByRole("main")
        .getByRole("group", { name: "Working", exact: true })
        .locator(`li[data-task="${ref}"] [data-part="ran"]`),
    ).toHaveText(`${CODEX_INSTANCE.label} is working on it in the background.`, {
      timeout: SLOW_MS,
    });
    await agents.close();

    await runsOf(page, ref)
      .first()
      .getByRole("button", { name: /^Stop .*'s run$/u })
      .click();
    await expect(stateOf(runsOf(page, ref).first())).toContainText(/Stopping|Stopped/u, {
      timeout: 5_000,
    });
    for (const tab of [page, other]) {
      await expect(stateOf(runsOf(tab, ref).first())).toContainText(/^Stopped\./u, {
        timeout: SLOW_MS,
      });
      await expect(stateOf(runsOf(tab, ref).first())).toContainText(
        /Nothing it started was left\.|What it left running was ended\.|ended what it could find of it\./u,
      );
      await expect(
        runsOf(tab, ref)
          .first()
          .getByRole("button", { name: /^Stop .*'s run$/u }),
      ).toHaveCount(0);
      await expect(markerOf(tab, ref)).not.toHaveAttribute("data-kind", "working");
    }
    await other.close();
  });

  test("a run queued behind the task's other run says why it waits, and starts once that one stopped @one-browser", async ({
    page,
    runs: world,
  }) => {
    const ref = await addTask(world, "Rebuild the search index");
    world.codex(ref, ["hold", "answer"]);
    await openTask(page, world, ref);
    await runButton(page, ref).click();
    await expect(stateOf(runsOf(page, ref).first())).toContainText("is working on it", {
      timeout: SLOW_MS,
    });
    await composerOf(page, ref).fill("Then check the results");
    await runButton(page, ref).click();
    const queued = runsOf(page, ref).nth(1);
    await expect(stateOf(queued)).toContainText(
      "Waiting to start: this task's other run ends first.",
      { timeout: SLOW_MS },
    );
    // The first run's Codex has taken its case: the next is the queued run's.
    await expect.poll(() => world.codexLeft(ref), { timeout: SLOW_MS }).toEqual(["answer"]);
    await runsOf(page, ref)
      .first()
      .getByRole("button", { name: /^Stop .*'s run$/u })
      .click();
    await expect(stateOf(queued)).toContainText("Done.", { timeout: SLOW_MS });
    await expect(queued.locator('[data-part="run-said"]')).toContainText(
      "Asked: Then check the results",
    );
  });

  test("a queued run's Stop on its way says it is stopping, and the service's answer how it ended; a read of the runs that failed says so @one-browser", async ({
    page,
    runs: world,
  }) => {
    const ref = await addTask(world, "Archive last year's invoices");
    world.codex(ref, ["hold", "answer"]);
    await openTask(page, world, ref);
    await runButton(page, ref).click();
    const first = runsOf(page, ref).first();
    await expect(stateOf(first)).toContainText("is working on it", { timeout: SLOW_MS });
    await composerOf(page, ref).fill("Then list what is missing");
    await runButton(page, ref).click();
    const queued = runsOf(page, ref).nth(1);
    await expect(stateOf(queued)).toContainText("Waiting to start", { timeout: SLOW_MS });

    // The Stop is held on its way: the run says it is stopping, never that it stopped. A read of
    // the runs meanwhile would show the run as the service still has it, queued with its Stop, so
    // the reads are held with it: the working run's own events start one at any moment.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const hold = async (route: Route): Promise<void> => {
      await held;
      await route.continue();
    };
    await page.route("**/api/v1/launch/stop", hold);
    await page.route("**/api/v1/launch/runs", hold);
    await queued.getByRole("button", { name: /^Stop .*'s run$/u }).click();
    await expect(stateOf(queued)).toHaveText("Stopping.");
    await expect(queued.getByRole("button", { name: /^Stop .*'s run$/u })).toHaveCount(0);
    await runPictures(page, "run-stop-on-its-way", () => queued.scrollIntoViewIfNeeded());
    release();
    await expect(stateOf(queued)).toHaveText("Stopped before it started.", { timeout: SLOW_MS });
    await page.unroute("**/api/v1/launch/stop");
    await page.unroute("**/api/v1/launch/runs");

    // A read of the runs that fails: the thread says so, and shows no run it cannot vouch for.
    await page.route("**/api/v1/launch/runs", (route) => route.abort());
    await page.reload();
    const failed = taskWindow(page, ref).locator('[data-part="runs-failed"]');
    await expect(failed).toBeVisible({ timeout: SLOW_MS });
    await runPictures(page, "runs-read-failed", () => failed.scrollIntoViewIfNeeded());
    await page.unroute("**/api/v1/launch/runs");
    await page.reload();
    await expect(taskWindow(page, ref).locator('[data-part="runs-failed"]')).toHaveCount(0);
    const working = runsOf(page, ref).first();
    await expect(stateOf(working)).toContainText("is working on it", { timeout: SLOW_MS });
    await working.getByRole("button", { name: /^Stop .*'s run$/u }).click();
    await expect(stateOf(working)).toContainText(/^Stopped\./u, { timeout: SLOW_MS });
  });
});

test.describe("[M6.page.e2e.needs] A run that needs the person, and one that failed", () => {
  test("the agent's question is shown with the field its answer is typed in, findable from the row and Agents; Reply answers it with a run of its own; a signed-out agent's failure is said in its own words @one-browser", async ({
    page,
    runs: world,
  }) => {
    const ref = await addTask(world, "Prepare the monthly export");
    world.codex(ref, ["ask", "fail"]);
    await openTask(page, world, ref);
    await runButton(page, ref).click();
    const asked = runsOf(page, ref).first();
    await expect(stateOf(asked)).toContainText(
      `Needs you: ${CODEX_INSTANCE.label} stopped to ask you something.`,
      { timeout: SLOW_MS },
    );
    await expect(asked.locator('[data-part="run-said"]')).toContainText(FAKE_QUESTION);
    await expect(markerOf(page, ref)).toHaveAttribute("data-kind", "needs_input");
    // From Needs you on Today, the task's line opens its window with the focus in that field.
    await signIn(page, world, `/s/${world.mira.id}/today`);
    await showsSpace(page, world.mira.name);
    await page
      .locator('[data-part="today-questions"]')
      .getByRole("button", { name: /^Prepare the monthly export/u })
      .click();
    await expect(taskWindow(page, ref).locator('[data-part="reply-words"]')).toBeFocused({
      timeout: SLOW_MS,
    });
    // Under the question, where the answer is typed, and Reply beside Continue.
    const reply = asked.locator('[data-part="reply"]');
    await expect(
      reply.getByRole("textbox", { name: `Your answer to ${CODEX_INSTANCE.label}` }),
    ).toBeVisible();
    await expect(reply.getByRole("button")).toHaveText([
      "Reply",
      `Continue in ${CODEX_INSTANCE.label}`,
    ]);

    // Agents lists it under Needs you, without opening the task.
    await signIn(page, world, `/s/${world.mira.id}/agents`);
    await showsSpace(page, world.mira.name);
    const needs = page.locator("main").getByText("Needs you", { exact: true });
    await expect(needs).toBeVisible({ timeout: SLOW_MS });
    await expect(rowOf(page, ref)).toBeVisible();
    await expect(markerOf(page, ref)).toHaveAttribute("data-kind", "needs_input");

    // Reply is a run of its own with the answer as its words: the question no longer waits.
    await openTask(page, world, ref);
    await taskWindow(page, ref)
      .locator('[data-part="reply"]')
      .getByRole("textbox")
      .fill("November");
    await taskWindow(page, ref)
      .getByRole("button", { name: `Reply to ${CODEX_INSTANCE.label}` })
      .click();
    const failed = runsOf(page, ref).nth(1);
    await expect(failed.locator('[data-part="run-asked"]')).toContainText("November", {
      timeout: SLOW_MS,
    });
    await expect(taskWindow(page, ref).locator('[data-part="reply"]')).toHaveCount(0);
    await expect(stateOf(failed)).toContainText(`${CODEX_INSTANCE.label} ended with an error.`, {
      timeout: SLOW_MS,
    });
    await expect(failed.locator('[data-part="run-error"]')).toHaveText(
      `${FAKE_SIGNED_OUT} Sign in with: codex login`,
    );
    // The newest run no longer needs the person: the row's marker goes.
    await expect(markerOf(page, ref)).not.toHaveAttribute("data-kind", "needs_input");
  });
});

test.describe("[M6.page.e2e.ask-again] A request that ended with an error goes back in the prompt bar", () => {
  test("Ask again puts the words after what the bar holds, with the focus there; sent with another agent they make a new run with the same request; at 1,440 px and 390 px in Sumi and Washi", async ({
    page,
    runs: world,
  }) => {
    const ref = await addTask(world, "Export the invoices");
    world.codex(ref, ["fail", "answer", "answer"]);
    await openTask(page, world, ref);
    const composer = composerOf(page, ref);
    const request = "Export the November invoices as one file";
    await composer.fill(request);
    await composer.press(`${await modOf(page)}+Enter`);
    await expectWords(composer, "", { timeout: SLOW_MS });
    const failed = runsOf(page, ref).first();
    await expect(stateOf(failed)).toContainText(`${CODEX_INSTANCE.label} ended with an error.`, {
      timeout: SLOW_MS,
    });
    const again = failed.getByRole("button", { name: "Ask again", exact: true });
    await expect(again).toHaveAttribute("aria-description", /another agent/u);
    await runPictures(
      page,
      "run-ask-again",
      async () => {
        await failed.scrollIntoViewIfNeeded();
      },
      world,
    );

    // What the person typed stays, and the request follows it on a line of its own.
    await composer.fill("Also the credit notes");
    await again.click();
    await expectWords(composer, `Also the credit notes\n${request}`);
    await expect(composer).toBeFocused();
    // A second press puts nothing more.
    await again.click();
    await expectWords(composer, `Also the credit notes\n${request}`);

    // Into an empty bar, then sent with the other agent: a new run with the same request.
    await composer.fill("");
    await again.click();
    await expectWords(composer, request);
    await expect(composer).toBeFocused();
    const pick = async (label: string) => {
      await stripOf(page, ref).locator('[data-part="agent"]').click();
      await page
        .getByRole("listbox", { name: "Agents" })
        .getByRole("option", { name: label.replace(/^.* · /u, ""), exact: true })
        .click();
      await page.keyboard.press("Escape");
    };
    await pick(OTHER_LABEL);
    await stripOf(page, ref)
      .getByRole("button", { name: `Run with ${OTHER_LABEL}` })
      .click();
    const second = runsOf(page, ref).nth(1);
    await expect(second).toContainText(OTHER_LABEL);
    await expect(second.locator('[data-part="run-asked"]')).toHaveText(`You asked: ${request}`);
    await expect(stateOf(second)).toContainText("Done.", { timeout: SLOW_MS });
    // A run that ended well offers nothing new.
    await expect(second.locator('[data-part="run-ask-again"]')).toHaveCount(0);
    // The tests after this one run in the same space, with the agent it last ran with: the first.
    await pick(CODEX_INSTANCE.label);
    await runButton(page, ref).click();
    await expect(stateOf(runsOf(page, ref).nth(2))).toContainText("Done.", { timeout: SLOW_MS });
  });
});

test.describe("[M6.page.e2e.run-ends] What came of a background run, in Agents and in Activity", () => {
  test("a run that answered and one that failed are under Recent with how each ended, the failure in the agent's own words; Activity has a line for the question, the answer and the failure", async ({
    page,
    runs: world,
  }) => {
    const label = CODEX_INSTANCE.label;
    const answered = await addTask(world, "Check the delivery dates");
    const failed = await addTask(world, "Sort the receipts");
    world.codex(answered, ["answer"]);
    world.codex(failed, ["ask", "fail"]);

    await openTask(page, world, answered);
    await runButton(page, answered).click();
    await expect(stateOf(runsOf(page, answered).first())).toContainText("Done.", {
      timeout: SLOW_MS,
    });
    await openTask(page, world, failed);
    await runButton(page, failed).click();
    await expect(stateOf(runsOf(page, failed).first())).toContainText("Needs you", {
      timeout: SLOW_MS,
    });
    await runButton(page, failed).click();
    await expect(stateOf(runsOf(page, failed).nth(1))).toContainText("ended with an error.", {
      timeout: SLOW_MS,
    });

    // Neither run changed its task, and Agents still says what came of each without opening it.
    await signIn(page, world, `/s/${world.mira.id}/agents`);
    await showsSpace(page, world.mira.name);
    const ranOf = (ref: string) => rowOf(page, ref).locator('[data-part="ran"]');
    await expect(ranOf(answered)).toHaveText(`${label} answered.`, { timeout: SLOW_MS });
    await expect(ranOf(failed)).toContainText(`${label} ended with an error.`);
    await expect(ranOf(failed).locator('[data-part="ran-error"]')).toHaveText(
      `${FAKE_SIGNED_OUT} Sign in with: codex login`,
    );
    await runPictures(page, "agents-run-ends", async () => {
      await rowOf(page, failed).scrollIntoViewIfNeeded();
    });

    await signIn(page, world, `/s/${world.mira.id}/activity`);
    await showsSpace(page, world.mira.name);
    const line = (ref: string, words: string) =>
      page
        .getByRole("list", { name: "What agents did" })
        .locator("> li")
        .filter({ has: page.locator(`a[href$="/task/${ref}"]`) })
        .filter({ hasText: words });
    for (const [ref, words] of [
      [answered, "run answered"],
      [failed, "run asked a question"],
      [failed, "run failed"],
    ] as const) {
      await expect(line(ref, words)).toHaveCount(1, { timeout: SLOW_MS });
      await expect(line(ref, words)).toContainText(label);
    }
    await runPictures(page, "activity-run-ends", async () => {
      await page.evaluate(() => {
        window.scrollTo(0, 0);
      });
    });
  });
});

test.describe("[M6.page.e2e.earlier-asks] An earlier run's question stays in sight until it is answered", () => {
  test("a run queued before the question works while the question waits on the row and under Needs you, with its words; stopped, the question stays; a reply run answers it", async ({
    page,
    runs: world,
  }) => {
    const ref = await addTask(world, "Prepare the quarterly export");
    world.codex(ref, ["gate", "hold", "answer"]);
    await openTask(page, world, ref);
    await runButton(page, ref).click();
    const first = runsOf(page, ref).first();
    await expect(stateOf(first)).toContainText("is working on it", { timeout: SLOW_MS });
    await composerOf(page, ref).fill("Then check the totals");
    await runButton(page, ref).click();
    const second = runsOf(page, ref).nth(1);
    await expect(stateOf(second)).toContainText("this task's other run ends first", {
      timeout: SLOW_MS,
    });
    // The first run asks only now, after the second was queued.
    world.openGate(ref);
    await expect(stateOf(first)).toContainText("stopped to ask you something", {
      timeout: SLOW_MS,
    });
    await expect(stateOf(second)).toContainText("is working on it", { timeout: SLOW_MS });
    await expect(markerOf(page, ref)).toHaveAttribute("data-kind", "needs_input");
    // The field its answer is typed in stands under the run that asks, not the one that works.
    await expect(first.locator('[data-part="reply"]')).toBeVisible();
    await expect(second.locator('[data-part="reply"]')).toHaveCount(0);

    await signIn(page, world, `/s/${world.mira.id}/agents`);
    await showsSpace(page, world.mira.name);
    const question = rowOf(page, ref).locator('[data-part="question"]');
    await expect(question).toContainText(`${CODEX_INSTANCE.label} asks`, { timeout: SLOW_MS });
    await expect(question).toContainText(FAKE_QUESTION);
    await expect(markerOf(page, ref)).toHaveAttribute("data-kind", "needs_input");
    await runPictures(page, "run-earlier-asks-agents", () =>
      rowOf(page, ref).scrollIntoViewIfNeeded(),
    );

    // Stopping the run that works takes nothing of the question. It has taken its case, so the
    // reply gets the next.
    await expect.poll(() => world.codexLeft(ref), { timeout: SLOW_MS }).toEqual(["answer"]);
    await openTask(page, world, ref);
    await runsOf(page, ref)
      .nth(1)
      .getByRole("button", { name: /^Stop .*'s run$/u })
      .click();
    await expect(stateOf(runsOf(page, ref).nth(1))).toContainText("Stopped", { timeout: SLOW_MS });
    await expect(markerOf(page, ref)).toHaveAttribute("data-kind", "needs_input");
    await runPictures(page, "run-earlier-asks-row", () =>
      taskWindow(page, ref).scrollIntoViewIfNeeded(),
    );

    // The person's reply is a run that gets to work: the question is answered.
    await composerOf(page, ref).fill("The March one");
    await runButton(page, ref).click();
    const reply = runsOf(page, ref).nth(2);
    await expect(stateOf(reply)).toContainText("Done.", { timeout: SLOW_MS });
    await expect(reply.locator('[data-part="run-said"]')).toContainText("Asked: The March one");
    await expect(markerOf(page, ref)).not.toHaveAttribute("data-kind", "needs_input");
  });
});

test.describe("[M6.page.e2e.refused] A run that cannot start says why and keeps the words", () => {
  test("a folder that is gone, and one whose marker is missing, start nothing and keep what was typed @one-browser", async ({
    page,
    runs: world,
  }) => {
    const temp = mkdtempSync(join(tmpdir(), "ttasks-e2e-run-"));
    try {
      const folder = join(temp, "portal");
      mkdirSync(folder);
      const ref = await addTask(world, "Tag the portal release");
      const base = ((await world.op(world.mira.id, "task.get", { task: ref })) as { as_of: string })
        .as_of;
      const set = (await world.op(world.mira.id, "folder.manage", {
        action: "set",
        task: ref,
        folder,
        base,
      })) as { folder: string };
      await openTask(page, world, ref);
      const composer = composerOf(page, ref);

      // The set answered once the folder was marked, by its marker or, when a busy disk did not
      // write that in time, by what identifies the folder. A checkout made at its path is noticed.
      renameSync(folder, join(temp, "portal-aside"));
      mkdirSync(folder);
      await composer.fill("Tag it as 2.4");
      await runButton(page, ref).click();
      await expect(
        toast(page).filter({
          hasText: `This may not be the folder set for this task: its TTasks marker is missing. ${set.folder}.`,
        }),
      ).toBeVisible({ timeout: SLOW_MS });
      await expectWords(composer, "Tag it as 2.4");
      await expect(runsOf(page, ref)).toHaveCount(0);

      // The folder goes: the page says so, on the folder's line too.
      rmSync(folder, { recursive: true });
      await runButton(page, ref).click();
      await expect(
        toast(page).filter({
          hasText: `Folder not found on this computer: ${set.folder}. Nothing was started.`,
        }),
      ).toBeVisible({ timeout: SLOW_MS });
      await expect(taskWindow(page, ref).locator('[data-part="place"]')).toHaveAttribute(
        "data-state",
        "missing",
      );
      await expectWords(composer, "Tag it as 2.4");
      await expect(runsOf(page, ref)).toHaveCount(0);
    } finally {
      rmSync(temp, { recursive: true, force: true, maxRetries: 60, retryDelay: 250 });
    }
  });
});

test.describe("[M6.page.e2e.screens] A run's states in both themes: screenshots and axe", () => {
  test("a run that could not be stopped says so and keeps Stop, at 1,440 px and 390 px in Sumi and Washi, axe clean", async ({
    browser,
    runs: world,
  }) => {
    const ref = await addTask(world, "Screens: a run that could not be stopped");
    world.codex(ref, ["hold"]);
    const context = await browser.newContext({
      bypassCSP: true,
      viewport: { width: 1440, height: 1000 },
      reducedMotion: "reduce",
    });
    try {
      const page = await context.newPage();
      await openTask(page, world, ref);
      await runButton(page, ref).click();
      await expect(stateOf(runsOf(page, ref).first())).toContainText("is working on it", {
        timeout: SLOW_MS,
      });
      await runsOf(page, ref)
        .first()
        .getByRole("button", { name: /^Stop .*'s run$/u })
        .click();
      await expect(stateOf(runsOf(page, ref).first())).toContainText(/^Stopped\./u, {
        timeout: SLOW_MS,
      });
      // No fake agent can outlive a Stop of the real service: the service's answer about the run
      // says what it says of a run whose processes could not be confirmed ended.
      await page.route("**/api/v1/launch/runs", async (route) => {
        const response = await answerOf(route).catch(() => undefined);
        if (response === undefined) {
          await route.abort().catch(() => undefined);
          return;
        }
        const body = (await response.json()) as { result: { runs: Record<string, unknown>[] } };
        const runs = body.result.runs.map((run) => ({
          ...run,
          state: "unknown",
          reason: "stop_timed_out",
        }));
        await route
          .fulfill({ response, json: { ...body, result: { ...body.result, runs } } })
          .catch(() => undefined);
      });
      await eachTheme(world, async (theme) => {
        await openTask(page, world, ref);
        const entry = runsOf(page, ref).first();
        await expect(stateOf(entry)).toContainText(
          `${CODEX_INSTANCE.label} could not be stopped: it, or something it started, may still be running. Stop tries again.`,
          { timeout: SLOW_MS },
        );
        await expect(entry.getByRole("button", { name: /^Stop .*'s run$/u })).toBeVisible();
        const row = taskWindow(page, ref);
        await row.scrollIntoViewIfNeeded();
        await picture(row, `run-unknown-${theme}-1440.png`);
        expect(await axeFound(page, ['[data-part="window-dialog"]']), `axe in ${theme}`).toEqual(
          [],
        );
        await page.setViewportSize({ width: 390, height: 900 });
        await entry.scrollIntoViewIfNeeded();
        const scroll = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(scroll, "horizontal scroll at 390 px").toBeLessThanOrEqual(0);
        await picture(page, `run-unknown-${theme}-390.png`);
        await page.setViewportSize({ width: 1440, height: 1000 });
      });
    } finally {
      await context.unrouteAll({ behavior: "ignoreErrors" });
      for (const open of context.pages()) await open.unrouteAll({ behavior: "ignoreErrors" });
      await context.close();
    }
  });

  test("working, queued, done, needs you and failed, at 1,440 px and 390 px in Sumi and Washi, axe clean; a wrapped head keeps each fact whole", async ({
    browser,
    runs: world,
  }) => {
    // Two themes, two widths, two tasks and a check of each: slow, never stuck.
    test.setTimeout(420_000);
    const working = await addTask(world, "Screens: a run that works");
    const ended = await addTask(world, "Screens: runs that ended");
    world.codex(working, ["hold", "answer"]);
    world.codex(ended, ["answer", "fail", "ask"]);
    const page = await (
      await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    ).newPage();
    await openTask(page, world, ended);
    for (const n of [0, 1, 2]) {
      await runButton(page, ended).click();
      await expect(stateOf(runsOf(page, ended).nth(n))).not.toContainText(/working|Waiting/u, {
        timeout: SLOW_MS,
      });
    }
    await openTask(page, world, working);
    await runButton(page, working).click();
    await expect(stateOf(runsOf(page, working).first())).toContainText("is working on it", {
      timeout: SLOW_MS,
    });
    await expect.poll(() => world.codexLeft(working), { timeout: SLOW_MS }).toEqual(["answer"]);
    await composerOf(page, working).fill("Then summarise what changed");
    await runButton(page, working).click();
    await expect(stateOf(runsOf(page, working).nth(1))).toContainText("Waiting to start");
    await page.context().close();

    await eachTheme(world, async (theme) => {
      const context = await browser.newContext({
        bypassCSP: true,
        viewport: { width: 1440, height: 1000 },
        reducedMotion: "reduce",
      });
      try {
        const shot = await context.newPage();
        for (const ref of [working, ended]) {
          await openTask(shot, world, ref);
          const row = taskWindow(shot, ref);
          await expect(runsOf(shot, ref).last()).toBeVisible();
          await row.scrollIntoViewIfNeeded();
          const name = ref === working ? "working" : "ended";
          await picture(row, `run-${name}-${theme}-1440.png`);
          if (ref === ended) {
            // The question that waits, with the field its answer is typed in.
            await row.locator('[data-part="reply"]').scrollIntoViewIfNeeded();
            await picture(row, `run-asks-${theme}-1440.png`);
          }
          expect(await axeFound(shot, ['[data-part="window-dialog"]']), `axe in ${theme}`).toEqual(
            [],
          );
          await shot.setViewportSize({ width: 390, height: 900 });
          await runsOf(shot, ref).last().scrollIntoViewIfNeeded();
          const scroll = await shot.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect(scroll, "horizontal scroll at 390 px").toBeLessThanOrEqual(0);
          if (ref === working) {
            // Its head is long enough to wrap at 390 px: each fact stays whole.
            const head = await headOf(runsOf(shot, ref).first());
            expect(head.lines, "the run's head wraps").toBeGreaterThan(1);
            expect(await splitFacts(shot), "a fact split over two lines").toEqual([]);
          }
          await picture(shot, `run-${name}-${theme}-390.png`);
          await shot.setViewportSize({ width: 1440, height: 1000 });
        }
        // The other agent that can run is one click away, on the chip beside Run.
        await openTask(shot, world, ended);
        await expect(runsOf(shot, ended)).toHaveCount(3);
        await stripOf(shot, ended).locator('[data-part="agent"]').click();
        await expect(
          shot
            .getByRole("listbox", { name: "Agents" })
            .getByRole("option", { name: OTHER_LABEL.replace(/^.* · /u, "") }),
        ).toBeVisible();
        await taskWindow(shot, ended).locator('[data-part="strip"]').scrollIntoViewIfNeeded();
        await picture(shot, `run-menu-${theme}-1440.png`);
        await shot.keyboard.press("Escape");

        await signIn(shot, world, `/s/${world.mira.id}/agents`);
        await showsSpace(shot, world.mira.name);
        await expect(rowOf(shot, ended)).toBeVisible({ timeout: SLOW_MS });
        await expect(markerOf(shot, ended)).toHaveAttribute("data-kind", "needs_input");
        await expect(markerOf(shot, working)).toHaveAttribute("data-kind", "working");
        await picture(shot, `run-agents-${theme}-1440.png`);
        await shot.setViewportSize({ width: 390, height: 900 });
        await picture(shot, `run-agents-${theme}-390.png`);
        // A run's card on Agents goes on with its conversation as it does in the list.
        await rowOf(shot, ended).locator('[data-part="title"]').click();
        await threadDrawn(taskWindow(shot, ended));
        const continued = runsOf(shot, ended)
          .last()
          .getByRole("button", { name: /^Continue/u });
        await continued.scrollIntoViewIfNeeded();
        await expect(continued).toHaveText(`Continue in ${CODEX_INSTANCE.label}`);
        await picture(shot, `run-agents-continue-${theme}-390.png`);
        await shot.setViewportSize({ width: 1440, height: 1000 });
        await continued.scrollIntoViewIfNeeded();
        await picture(shot, `run-agents-continue-${theme}-1440.png`);
      } finally {
        await context.close();
      }
    });
    // The run that works is stopped, so the world ends with no run of this test left.
    const last = await (await browser.newContext()).newPage();
    await openTask(last, world, working);
    await runsOf(last, working)
      .first()
      .getByRole("button", { name: /^Stop .*'s run$/u })
      .click();
    await expect(stateOf(runsOf(last, working).nth(1))).toContainText("Done.", {
      timeout: SLOW_MS,
    });
    await last.context().close();
  });
});

test.describe("[M6.page.e2e.run-finished] A finished task is reopened on its status, and Run says so", () => {
  test("on a finished task Run starts nothing, by a click or its key, and says Reopen is beside the status; once reopened it runs; at 1,440 px and 390 px in Sumi and Washi", async ({
    browser,
    runs: world,
  }) => {
    test.setTimeout(240_000);
    const ref = await addTask(world, "Finished: renew the library card");
    const { as_of } = (await world.op(world.mira.id, "task.get", { task: ref })) as {
      as_of: string;
    };
    await world.op(world.mira.id, "task.finish", { task: ref, base: as_of });
    const reopen = (page: Page) => taskWindow(page, ref).locator('[data-part="reopen"]');
    await eachTheme(world, async (theme) => {
      const context = await browser.newContext({
        bypassCSP: true,
        viewport: { width: 1440, height: 1000 },
        reducedMotion: "reduce",
      });
      try {
        const shot = await context.newPage();
        await openTask(shot, world, ref);
        await expect(runButton(shot, ref)).toHaveAttribute("aria-disabled", "true");
        await expect(runButton(shot, ref)).toHaveAttribute("aria-description", /Reopen/u);
        await expect(reopen(shot)).toBeVisible();
        await taskWindow(shot, ref).locator('[data-part="strip"]').scrollIntoViewIfNeeded();
        await picture(shot, `run-finished-${theme}-1440.png`);
        expect(await axeFound(shot, ['[data-part="window-dialog"]']), `axe in ${theme}`).toEqual(
          [],
        );
        await shot.setViewportSize({ width: 390, height: 900 });
        await taskWindow(shot, ref).locator('[data-part="strip"]').scrollIntoViewIfNeeded();
        await picture(shot, `run-finished-${theme}-390.png`);
      } finally {
        await context.close();
      }
    });
    const page = await (await browser.newContext()).newPage();
    await openTask(page, world, ref);
    // Playwright waits for a control to be enabled: the click a person can still make is forced.
    await runButton(page, ref).click({ force: true });
    await composerOf(page, ref).press(`${await modOf(page)}+Enter`);
    await expect(toast(page)).toContainText("Reopen beside its status");
    await reopen(page).click();
    await expect(runButton(page, ref)).toHaveAttribute("aria-disabled", "false", {
      timeout: SLOW_MS,
    });
    await expect(runsOf(page, ref)).toHaveCount(0);
    await page.context().close();
  });
});

test.describe("[M6.page.e2e.run-node] Run on a project: its newest run under the heading, and a reply to its question", () => {
  test("Run works through the project; its question shows under the heading, the reply is a run of its own that answers it, and its answer shows there", async ({
    page,
    runs: world,
  }) => {
    await watchViolations(page);
    const made = (await world.op(world.mira.id, "group.manage", {
      action: "create",
      path: `Fixture yard (${test.info().project.name})`,
    })) as { project: { id: string } };
    const project = made.project.id;
    world.codex(project, ["ask", "answer"]);
    await signIn(page, world, `/s/${world.mira.id}/project/${project}`);
    await showsSpace(page, world.mira.name);
    await page.locator('[data-part="node-run"]').click();
    const newest = page.locator('[data-part="node-runs"]');
    await expect(newest.locator('[data-part="run-state"]')).toContainText(
      `Needs you: ${CODEX_INSTANCE.label} stopped to ask you something.`,
      { timeout: SLOW_MS },
    );
    await expect(newest.locator('[data-part="run-said"]')).toContainText(FAKE_QUESTION);
    await expect(newest.locator('[data-part="run-asked"]')).toHaveText(
      "You asked it to work through what is under it.",
    );
    await runPictures(page, "run-node-asks", () => newest.scrollIntoViewIfNeeded(), world);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);

    // The reply is a run of its own: its brief quotes the question, and its words are the request.
    const field = newest.getByRole("textbox", { name: `Your answer to ${CODEX_INSTANCE.label}` });
    await field.fill("June");
    // What is typed is kept until the service took it: a reload brings it back.
    await page.reload();
    await expect(field).toHaveValue("June", { timeout: SLOW_MS });
    await newest.getByRole("button", { name: `Reply to ${CODEX_INSTANCE.label}` }).click();
    await expect(newest.locator('[data-part="run-said"]')).toContainText("Asked: June", {
      timeout: SLOW_MS,
    });
    await expect(newest.locator('[data-part="reply"]')).toHaveCount(0);
    await runPictures(page, "run-node-answered", () => newest.scrollIntoViewIfNeeded());
    expect(world.codexLeft(project)).toEqual([]);
    expect(await axeFound(page, ['[data-part="node-runs"]'])).toEqual([]);
    expect(await violations(page)).toEqual([]);
  });
});

test.describe("[M6.page.e2e.run-node] An answer typed for one question stays with it", () => {
  test("words typed under a project's question never stand under the next question there @one-browser", async ({
    page,
    runs: world,
  }) => {
    const made = (await world.op(world.mira.id, "group.manage", {
      action: "create",
      path: `Fixture barn (${test.info().project.name})`,
    })) as { project: { id: string } };
    const project = made.project.id;
    world.codex(project, ["ask", "ask"]);
    await signIn(page, world, `/s/${world.mira.id}/project/${project}`);
    await showsSpace(page, world.mira.name);
    const runsHere = page.locator('[data-part="node-runs"]');
    const field = runsHere.getByRole("textbox", { name: `Your answer to ${CODEX_INSTANCE.label}` });
    await page.locator('[data-part="node-run"]').click();
    await expect(field).toBeVisible({ timeout: SLOW_MS });
    await field.fill("Kept for the first question");
    // Another run there answers the first question, and asks one of its own.
    await page.locator('[data-part="node-run"]').click();
    await expect.poll(() => world.codexLeft(project), { timeout: SLOW_MS }).toEqual([]);
    await expect(runsHere.locator('[data-part="reply"]')).toHaveCount(1, { timeout: SLOW_MS });
    await expect(field).toHaveValue("", { timeout: SLOW_MS });
    await page.reload();
    await expect(field).toBeVisible({ timeout: SLOW_MS });
    await expect(field).toHaveValue("");
  });
});

test.describe("[M6.page.e2e.run-node] Two runs on a project: each that may still work shows with its own Stop", () => {
  test("a second run waits for the first; both show, newest first, each with its Stop; stopping the working one lets the queued one run @one-browser", async ({
    page,
    runs: world,
  }) => {
    const made = (await world.op(world.mira.id, "group.manage", {
      action: "create",
      path: `Fixture shed (${test.info().project.name})`,
    })) as { project: { id: string } };
    const project = made.project.id;
    world.codex(project, ["hold", "answer"]);
    await signIn(page, world, `/s/${world.mira.id}/project/${project}`);
    await showsSpace(page, world.mira.name);
    const entries = page.locator('[data-part="node-runs"] [data-part="run"]');
    await page.locator('[data-part="node-run"]').click();
    await expect(stateOf(entries.first())).toContainText("is working on it", { timeout: SLOW_MS });
    await page.locator('[data-part="node-run"]').click();
    await expect(entries).toHaveCount(2, { timeout: SLOW_MS });
    await expect(stateOf(entries.first())).toContainText(
      "Waiting to start: this project's other run ends first.",
    );
    await expect(entries.nth(0).locator('[data-part="run-stop"]')).toBeVisible();
    await expect(entries.nth(1).locator('[data-part="run-stop"]')).toBeVisible();
    await expect.poll(() => world.codexLeft(project), { timeout: SLOW_MS }).toEqual(["answer"]);
    await entries.nth(1).locator('[data-part="run-stop"]').click();
    await expect(stateOf(entries.first())).toContainText("Done.", { timeout: SLOW_MS });
    await expect(entries).toHaveCount(1);
  });
});

test.describe("[M6.page.e2e.needs-nodes] A project's and the space's question under Needs you", () => {
  test("each is listed on Today without Dismiss, a project's line looks as a task's and opens its window with the question and its reply, and the runs make no page read the whole snapshot again @one-browser", async ({
    page,
    runs: world,
  }) => {
    const title = `Fixture porch (${test.info().project.name})`;
    const made = (await world.op(world.mira.id, "group.manage", {
      action: "create",
      path: title,
    })) as { project: { id: string } };
    const project = made.project.id;
    world.codex(project, ["ask", "answer"]);
    world.codex("space", ["ask"]);
    // A task's question beside them, an agent's entry.
    const task = await addTask(world, "Fixture porch light");
    await world.op(
      world.mira.id,
      "entry.add",
      { task, kind: "question", text: "Which bulb?" },
      "agent",
    );
    // Snapshots the feed sends this page: one at the start, and none for a run's steps.
    let snapshots = 0;
    page.on("websocket", (ws) => {
      ws.on("framereceived", ({ payload }) => {
        if (String(payload).startsWith('{"type":"snapshot"')) snapshots += 1;
      });
    });
    const asks = page.locator('[data-part="node-runs"] [data-part="run-said"]');
    await signIn(page, world, `/s/${world.mira.id}/library`);
    await showsSpace(page, world.mira.name);
    await page.locator('[data-part="space-open"] [data-part="node-run"]').click();
    await expect(asks).toContainText(FAKE_QUESTION, { timeout: SLOW_MS });
    // The space's page heads as a project's screen does: its name, then Open, Run and Copy
    // together, then its run with the reply; the run never pushes the name down.
    const heading = page.getByRole("heading", { level: 1, name: `${world.mira.name} · Library` });
    const acts = page.locator('[data-part="space-open"]');
    const top = async (part: Locator) => (await part.boundingBox())?.y ?? Number.NaN;
    const bottom = async (part: Locator) => {
      const box = await part.boundingBox();
      return box === null ? Number.NaN : box.y + box.height;
    };
    expect(await bottom(heading)).toBeLessThanOrEqual(await top(acts));
    expect(await bottom(acts)).toBeLessThanOrEqual(
      await top(page.locator('[data-part="node-runs"]')),
    );
    const gaps = await acts.evaluate((row) => {
      const boxes = [...row.children].map((child) => child.getBoundingClientRect());
      return boxes.slice(1).map((box, at) => box.left - (boxes[at]?.right ?? box.left));
    });
    expect(Math.max(...gaps)).toBeLessThanOrEqual(12);
    await runPictures(page, "space-run-asks", () => heading.scrollIntoViewIfNeeded(), world);
    await page.getByRole("navigation").getByRole("link", { name: title }).click();
    await page.locator('[data-part="node-run"]').click();
    await expect(asks).toContainText(FAKE_QUESTION, { timeout: SLOW_MS });

    await page.getByRole("navigation").getByRole("link", { name: "Today" }).click();
    const needs = page.locator('[data-part="today-questions"]');
    for (const name of [title, world.mira.name]) {
      const line = needs.locator("li").filter({ has: page.getByRole("link", { name }) });
      await expect(line.locator('[data-part="question"]')).toContainText(FAKE_QUESTION, {
        timeout: SLOW_MS,
      });
      await expect(line.locator('[data-part="dismiss-question"]')).toHaveCount(0);
    }
    expect(snapshots).toBe(1);
    await runPictures(page, "needs-nodes", () => needs.scrollIntoViewIfNeeded(), world);
    // A project's line looks as a task's: the same name, not a link's colour or line.
    const look = (name: Locator) =>
      name.evaluate((element) => {
        const style = getComputedStyle(element);
        return `${style.color} ${style.fontWeight} ${style.textDecorationLine}`;
      });
    const taskLine = needs.getByRole("button", { name: /^Fixture porch light/u });
    await expect(taskLine).toBeVisible();
    expect(await look(needs.getByRole("link", { name: title }))).toBe(await look(taskLine));
    // It opens its window over Today, with the question and the field its answer is typed in.
    await needs.getByRole("link", { name: title }).click();
    const opened = page.locator(`[data-part="window-dialog"][data-ref="${project}"]`);
    await expect(opened).toBeVisible();
    await expect(opened.locator('[data-part="run-said"]')).toContainText(FAKE_QUESTION, {
      timeout: SLOW_MS,
    });
    await expect(
      opened.getByRole("textbox", { name: `Your answer to ${CODEX_INSTANCE.label}` }),
    ).toBeVisible();
    await runPictures(
      page,
      "needs-project-window",
      () => opened.locator('[data-part="reply"]').scrollIntoViewIfNeeded(),
      world,
    );
    // Reply there: the question goes, and the reply's own run says it went and how it goes.
    await opened
      .getByRole("textbox", { name: `Your answer to ${CODEX_INSTANCE.label}` })
      .fill("June");
    await opened.getByRole("button", { name: `Reply to ${CODEX_INSTANCE.label}` }).click();
    await expect(opened.locator('[data-part="run-asked"]')).toHaveText("You asked: June", {
      timeout: SLOW_MS,
    });
    await expect(opened.locator('[data-part="reply"]')).toHaveCount(0);
    await expect(opened.locator('[data-part="run-state"]')).toBeVisible();
    await expect.poll(() => world.codexLeft(project), { timeout: SLOW_MS }).toEqual([]);
    await runPictures(
      page,
      "needs-project-replied",
      () => opened.locator('[data-part="run"]').scrollIntoViewIfNeeded(),
      world,
    );
  });
});

test.describe("[M6.page.e2e.run-access] A run's options and access", () => {
  test("a run asked with Fast and Read only says so in the thread; Reply keeps both, and the next Run keeps Read only and drops the Fast its model does not offer", async ({
    page,
    runs: world,
  }) => {
    const ref = await addTask(world, "Read the meeting notes");
    world.codex(ref, ["ask", "answer", "answer"]);
    await openTask(page, world, ref);
    // Read only is chosen on the chip. The fake Codex lists no models, so none offers Fast here:
    // the first Run asks for it as a run of a model that offers it would.
    await stripOf(page, ref).locator('[data-part="agent"]').click();
    await page.locator('[data-part="option-access"]').click();
    await page.getByRole("menuitemradio", { name: /^Read only/u }).click();
    // The agent's menu stays open for more choices; Escape closes it and leaves the window.
    await expect(page.locator('[data-part="agent-menu"]')).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-part="agent-menu"]')).toHaveCount(0);
    await expect(taskWindow(page, ref)).toBeVisible();
    await page.route("**/api/v1/launch/run", (route) =>
      route.continue({
        postData: JSON.stringify({
          ...(route.request().postDataJSON() as object),
          options: { fast: true },
        }),
      }),
    );
    await runButton(page, ref).click();
    const first = runsOf(page, ref).nth(0);
    await expect(stateOf(first)).toContainText("Needs you", { timeout: SLOW_MS });
    await expect(first).toContainText("fast, read only");
    await page.unroute("**/api/v1/launch/run");

    // The answer runs as the run that asked.
    await taskWindow(page, ref).locator('[data-part="reply"]').getByRole("textbox").fill("Yes");
    await taskWindow(page, ref)
      .getByRole("button", { name: `Reply to ${CODEX_INSTANCE.label}` })
      .click();
    const reply = runsOf(page, ref).nth(1);
    await expect(stateOf(reply)).toContainText("Done.", { timeout: SLOW_MS });
    await expect(reply).toContainText("fast, read only");

    // The chip still names Read only; the fake Codex's default model offers no Fast, so none goes.
    await expect(stripOf(page, ref).locator('[data-part="agent-access"]')).toHaveText("Read only");
    await runButton(page, ref).click();
    const next = runsOf(page, ref).nth(2);
    await expect(stateOf(next)).toContainText("Done.", { timeout: SLOW_MS });
    await expect(next).toContainText("medium effort, read only");
    await runPictures(page, "run-access", () => next.scrollIntoViewIfNeeded(), world);
  });
});

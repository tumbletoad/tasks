// The Agents page and Plan usage with the Agent Monitor end to end, in Chromium and Firefox,
// against the real service process: without a monitor the page is as it was plus one quiet line;
// with the test kit's fake TTAM Core, steered through the world, every state of the monitor in words, at
// 1,440 and 390 px and in both themes, axe clean, with nothing to reach by pointer only and nothing
// of the monitor in the browser's storage or in a URL; and Plan usage in its window from the side
// menu's foot. The fake holds each passing state (before its hello, or before an answer) until the
// test has checked it: no state waits on a real answer's time. Fixture data only.
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { ttamAgent, ttamHomeId } from "../../packages/testkit/src/index.ts";
import { test } from "./fixture.ts";
import { axeFound, eachTheme, picture, showsSpace, signIn, splitFacts } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

/** Text of the recorded conversations that must stay on the page and in the service. */
const PRIVATE = [
  "synthetic-project",
  "Release checklist",
  "API documentation",
  "Survey the fixtures",
  "/home/mira",
  "11111111-2222-4333-8444-555555555555",
];

const status = (page: Page) => page.locator('[data-part="monitor-status"]');
const usageStatus = (page: Page) => page.locator('[data-part="usage-status"]');
const note = (page: Page) => page.locator('[data-part="monitor-note"]');
const sessions = (page: Page) => page.locator('[data-part="session"]');
const computer = (page: Page) => page.locator('[data-part="computer"]');
const usage = (page: Page) => page.locator('[data-part="usage"]');

async function openAgents(page: Page, world: World): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}/agents`);
  await showsSpace(page, world.mira.name);
}

/** The parts of the monitor on the page now, for axe. */
async function parts(page: Page): Promise<string[]> {
  const found: string[] = [];
  for (const part of ["computer", "monitor-note"]) {
    if ((await page.locator(`[data-part="${part}"]`).count()) > 0)
      found.push(`[data-part="${part}"]`);
  }
  return found;
}

/** The state in this theme at 1,440 and 390 px: pictures, axe and no sideways scroll. */
async function widths(page: Page, name: string, theme: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await picture(page, `agents-${name}-${theme}-1440.png`, { fullPage: true });
  expect(await axeFound(page, await parts(page)), `axe in ${theme}`).toEqual([]);
  await page.setViewportSize({ width: 390, height: 900 });
  const scroll = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(scroll, "horizontal scroll at 390 px").toBeLessThanOrEqual(0);
  expect(await splitFacts(page), "a fact split at 390 px").toEqual([]);
  await picture(page, `agents-${name}-${theme}-390.png`, { fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
}

/** The state in every theme of this browser, at both widths. */
async function shots(page: Page, world: World, name: string): Promise<void> {
  await eachTheme(world, async (theme) => {
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme, { timeout: SLOW_MS });
    await widths(page, name, theme);
  });
}

/** The monitor's part shows a picture that is not current, with its age. */
async function notCurrent(page: Page): Promise<void> {
  await expect(computer(page)).toHaveAttribute("data-stale", "true", { timeout: SLOW_MS });
  await expect(status(page)).toContainText("Not updating: this is what TTAM Core saw");
}

test.describe("[A5.agents.e2e.none] without a monitor the Agents page is as it was, plus one quiet line", () => {
  test("TTasks' own part, one line about the missing monitor, and no part of the monitor", async ({
    page,
    world,
  }) => {
    await openAgents(page, world);
    await expect(note(page)).toHaveText(
      "TTAM Core is missing from TTasks. Run TTasks's one-line install again to see every agent on this computer here.",
      { timeout: SLOW_MS },
    );
    await expect(computer(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Plan usage" })).toHaveCount(0);
  });

  test("the page says at once that the monitor is missing, at its first opening and each after", async ({
    page,
    world,
  }) => {
    // Every line of the monitor's part the page shows, however briefly.
    await page.addInitScript(() => {
      const seen: string[] = [];
      (window as unknown as { seen: string[] }).seen = seen;
      new MutationObserver(() => {
        for (const part of document.querySelectorAll(
          '[data-part="monitor-status"], [data-part="monitor-note"]',
        )) {
          const line = part.textContent;
          if (seen.at(-1) !== line) seen.push(line);
        }
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await openAgents(page, world);
    await expect(note(page)).toBeVisible({ timeout: SLOW_MS });
    for (let i = 0; i < 2; i += 1) {
      await page.getByRole("link", { name: "Today" }).click();
      await expect(note(page)).toHaveCount(0);
      await page.getByRole("link", { name: "Agents" }).click();
      await expect(note(page)).toBeVisible();
    }
    // The page never says it is looking first.
    const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
    expect(seen).toEqual([
      "TTAM Core is missing from TTasks. Run TTasks's one-line install again to see every agent on this computer here.",
    ]);
  });
});

test.describe("[A5.agents.e2e.screens] every state of the monitor on the Agents page, in both themes and at both widths", () => {
  test("looking, settling, agents, none running, a lost service, not updating, failed, missing and not fitting", async ({
    browser,
    monitored: world,
  }) => {
    // Nine states, two themes, two widths, and a restart of the service.
    test.setTimeout(600_000);
    const context = await browser.newContext({
      bypassCSP: true,
      viewport: { width: 1440, height: 1000 },
      reducedMotion: "reduce",
    });
    const urls: string[] = [];
    try {
      const page = await context.newPage();
      page.on("request", (request) => {
        urls.push(request.url());
      });

      // Looking: the monitor is held before its hello.
      world.monitor("hold");
      await openAgents(page, world);
      await expect(status(page)).toHaveText("Looking for agents on this computer.", {
        timeout: SLOW_MS,
      });
      // TTasks' own rows are there at once, above the monitor's part.
      await expect(page.getByRole("heading", { name: "On this computer" })).toBeVisible();
      await shots(page, world, "looking");

      world.monitor("settling");
      await expect(status(page)).toHaveText(
        "Still looking: an agent may be missing for a moment.",
        { timeout: SLOW_MS },
      );
      await shots(page, world, "settling");

      world.monitor("");
      await expect(sessions(page)).toHaveCount(7, { timeout: SLOW_MS });
      await expect(status(page)).toHaveText("");
      await expect(sessions(page).first()).toContainText("Working");
      // Plan usage is its own window's, not the page's.
      await expect(usage(page)).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Plan usage" })).toHaveCount(0);
      // Nothing in the monitor's part asks for a pointer: it holds no control at all.
      await expect(computer(page).locator("a, button, input, [tabindex]")).toHaveCount(0);
      await shots(page, world, "sessions");

      // A row of TTasks' own keeps its focus and its place while the monitor's parts change.
      await world.agentLog(world.mira.id, world.task.id, "Checked the fixtures");
      const row = page.locator(`main li[data-task="${world.task.ref}"]`);
      await expect(row).toBeVisible({ timeout: SLOW_MS });
      const title = row.locator('[data-part="title"]');
      await title.focus();
      const place = (await row.boundingBox())?.y;
      expect(place).toBeDefined();
      world.monitor("no_agents");
      await expect(status(page)).toHaveText("TTAM Core sees no agent on this computer.", {
        timeout: SLOW_MS,
      });
      await expect(title).toBeFocused();
      expect((await row.boundingBox())?.y).toBe(place);
      world.monitor("");
      await expect(sessions(page)).toHaveCount(7, { timeout: SLOW_MS });
      await expect(title).toBeFocused();
      expect((await row.boundingBox())?.y).toBe(place);
      world.monitor("no_agents");
      await expect(status(page)).toHaveText("TTAM Core sees no agent on this computer.", {
        timeout: SLOW_MS,
      });
      await shots(page, world, "empty");

      // The service goes away (an update, a restart): what the page shows is as it was.
      world.monitor("");
      await expect(sessions(page)).toHaveCount(7, { timeout: SLOW_MS });
      await world.restart(async () => {
        await notCurrent(page);
        await expect(
          page.getByText("TTasks's service is not running. Trying again."),
        ).toBeVisible();
        const theme = (await page.locator("html").getAttribute("data-theme")) ?? "sumi";
        await widths(page, "offline", theme);
      });
      await openAgents(page, world);
      await expect(sessions(page)).toHaveCount(7, { timeout: SLOW_MS });

      // Not updating: an answer is held, and is soon overdue.
      world.monitor("hold");
      await expect(status(page)).toContainText("TTAM Core has not answered for a while.", {
        timeout: SLOW_MS,
      });
      await notCurrent(page);
      await shots(page, world, "not-updating");
      world.monitor("");
      await expect(status(page)).toHaveText("", { timeout: SLOW_MS });
      await expect(computer(page)).not.toHaveAttribute("data-stale");

      // Failed: the child ends mid-answer, again each time it is started.
      world.monitor("die");
      await expect(status(page)).toContainText(
        "TTAM Core stopped answering. If this lasts, run ttasks doctor.",
        { timeout: SLOW_MS },
      );
      await notCurrent(page);
      await expect(sessions(page)).toHaveCount(7);
      await shots(page, world, "failed");

      // Missing: the next start finds no monitor. Only the quiet line is left.
      world.monitor("none");
      await expect(note(page)).toHaveText(
        `TTAM Core is missing from TTasks. Run TTasks's one-line install again to see every agent on this computer here.`,
        {
          timeout: SLOW_MS,
        },
      );
      await expect(computer(page)).toHaveCount(0);
      await shots(page, world, "missing");

      // Does not fit: opening the page looks again.
      world.monitor("version=9,2");
      await openAgents(page, world);
      await expect(note(page)).toContainText("This TTAM Core does not fit TTasks. Run TTasks's", {
        timeout: SLOW_MS,
      });
      await shots(page, world, "does-not-fit");

      // Nothing of the monitor in the browser's storage, or in any address the page asked for.
      const kept = await page.evaluate(async () => {
        const all: string[] = [];
        for (const store of [localStorage, sessionStorage]) {
          for (let i = 0; i < store.length; i += 1) {
            const key = store.key(i) ?? "";
            all.push(key, store.getItem(key) ?? "");
          }
        }
        for (const db of await indexedDB.databases()) all.push(db.name ?? "");
        all.push(document.cookie);
        return all.join("\n");
      });
      for (const text of PRIVATE) {
        expect(kept, "the browser's storage").not.toContain(text);
        expect(
          urls.filter((url) => url.includes(encodeURIComponent(text)) || url.includes(text)),
        ).toEqual([]);
      }
    } finally {
      world.monitor("");
      await context.close();
    }
  });
});

test.describe("[A5.agents.e2e.usage] Plan usage opens from the side menu's foot over any page", () => {
  test("each account's limits, reasons from TTAM Core, no plan, and a missing monitor, in both themes, at 1,440 px and in the drawer at 390 px", async ({
    browser,
    monitored: world,
  }) => {
    test.setTimeout(300_000);
    const context = await browser.newContext({
      bypassCSP: true,
      viewport: { width: 1440, height: 1000 },
      reducedMotion: "reduce",
    });
    try {
      const page = await context.newPage();
      world.monitor("");
      await signIn(page, world, `/s/${world.mira.id}/today`);
      await showsSpace(page, world.mira.name);
      const side = page.getByRole("navigation", { name: "Views and projects" });
      await side.getByRole("button", { name: "Plan usage" }).click();
      const window = page.getByRole("dialog", { name: "Plan usage" });
      // Its name stands where a path would, as Settings' does.
      await expect(window.locator('[data-part="window-path"]')).toHaveText("Plan usage");
      await expect(window.locator('[data-part="account"]')).toHaveCount(7, { timeout: SLOW_MS });
      await expect(usageStatus(page)).toHaveCount(0);
      await eachTheme(world, async (theme) => {
        await picture(page, `usage-window-${theme}-1440.png`);
        expect(await axeFound(page, ["[data-window]"]), `axe in ${theme}`).toEqual([]);
      });

      // TTAM Core says why an account has no fresh reading, and which homes share one account.
      world.monitor("reasons");
      await expect(usage(page)).toContainText(
        "Grok's billing service turned the request away (a rate limit).",
        { timeout: SLOW_MS },
      );
      await expect(usage(page)).toContainText(/Asks again in \d+ min/);
      await expect(usage(page)).toContainText("Sign-in expired: start Antigravity.");
      await expect(usage(page)).toContainText("Same account as spare");

      world.monitor("no_plans");
      await expect(usageStatus(page)).toHaveText(
        "TTAM Core finds no agent app signed in to a plan on this computer.",
        { timeout: SLOW_MS },
      );
      await expect(window.locator('[data-part="account"]')).toHaveCount(0);
      await picture(page, "usage-window-none-1440.png");
      world.monitor("");
      await expect(window.locator('[data-part="account"]')).toHaveCount(7, { timeout: SLOW_MS });
      await page.keyboard.press("Escape");
      await expect(window).toHaveCount(0);

      // Narrow, from the drawer's foot.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole("button", { name: "Menu" }).click();
      await page
        .getByRole("dialog", { name: "Views and projects" })
        .getByRole("button", { name: "Plan usage" })
        .click();
      await expect(window.locator('[data-part="account"]')).toHaveCount(7, { timeout: SLOW_MS });
      const sideways = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(sideways, "horizontal scroll at 390 px").toBeLessThanOrEqual(0);
      await eachTheme(world, async (theme) => {
        await picture(page, `usage-window-${theme}-390.png`);
      });

      // Missing: the window says the install needs mending.
      world.monitor("none");
      await expect(usageStatus(page)).toHaveText(
        `TTAM Core is missing from TTasks. Run TTasks's one-line install again to see the plans' usage here.`,
        {
          timeout: SLOW_MS,
        },
      );
      await picture(page, "usage-window-no-monitor-390.png");
    } finally {
      world.monitor("");
      await context.close();
    }
  });
});

test.describe("[A5.agents.e2e.homes] two accounts of one app stand under the names Settings gives them", () => {
  test("a second Claude Code home, with a session and without, each with its plan usage, Washi at 1,440 px and Sumi at 390 px", async ({
    browser,
    monitored: world,
  }) => {
    test.setTimeout(300_000);
    const homes = [join(world.appsHome, ".claude"), join(world.appsHome, ".claude-work")];
    for (const home of homes) mkdirSync(home, { recursive: true });
    const context = await browser.newContext({
      bypassCSP: true,
      viewport: { width: 1440, height: 1000 },
      reducedMotion: "reduce",
    });
    try {
      const page = await context.newPage();
      world.monitor("");
      // A session in the second home, which TTAM Core finds only because TTasks gives it.
      world.monitorAgents({
        homes: [],
        agents: [
          ttamAgent({
            row: "claude-work-row",
            provider: "claude",
            home: ttamHomeId("claude", homes[1] ?? ""),
            session: "bbbbbbbb-2222-4222-8222-00000000e2e1",
            name: "Draft the release notes",
            activity: "working",
          }),
        ],
      });
      // Settings lists both homes, each under its name.
      await signIn(page, world, `/s/${world.mira.id}/settings/apps`);
      const settings = page.getByRole("dialog", { name: "Settings" });
      const names = settings.locator('li[data-app="claude-code"] > div > span:first-child');
      await expect(names).toHaveText(["Claude Code", "Claude Code · work"], {
        timeout: SLOW_MS,
      });
      await page.keyboard.press("Escape");

      await openAgents(page, world);
      const session = sessions(page).filter({ hasText: "Draft the release notes" });
      await expect(session).toContainText("Claude Code · work", { timeout: SLOW_MS });
      await expect(status(page)).toHaveText("", { timeout: SLOW_MS });

      const side = page.getByRole("navigation", { name: "Views and projects" });
      await side.getByRole("button", { name: "Plan usage" }).click();
      const window = page.getByRole("dialog", { name: "Plan usage" });
      const accounts = window.locator('[data-part="account"]');
      for (const name of ["Claude Code", "Claude Code · work"]) {
        // The recording's own Claude Code home stands beside them under its label from TTAM.
        const title = page.locator('[class*="title"]', {
          hasText: new RegExp(`^${name}Claude Max$`),
        });
        const account = accounts.filter({ has: title });
        await expect(account).toHaveCount(1, { timeout: SLOW_MS });
        await expect(account.locator('[data-part="window"]')).not.toHaveCount(0);
      }
      await eachTheme(world, async (theme) => {
        if (theme === "washi") {
          await page.setViewportSize({ width: 1440, height: 1000 });
          await picture(page, `homes-usage-${theme}-1440.png`);
          await page.keyboard.press("Escape");
          await picture(page, `homes-agents-${theme}-1440.png`, { fullPage: true });
          await side.getByRole("button", { name: "Plan usage" }).click();
        } else {
          await page.setViewportSize({ width: 390, height: 900 });
          await picture(page, `homes-usage-${theme}-390.png`);
          await page.keyboard.press("Escape");
          await picture(page, `homes-agents-${theme}-390.png`, { fullPage: true });
          await page.setViewportSize({ width: 1440, height: 1000 });
          await side.getByRole("button", { name: "Plan usage" }).click();
        }
      });
    } finally {
      world.monitorAgents(null);
      for (const home of homes) rmSync(home, { recursive: true, force: true });
      await context.close();
    }
  });
});

test.describe("[A5.agents.e2e.ask] the switch for asking the agent apps for plan usage", () => {
  test("turned off in Settings, Plan usage shows what the apps saved and says where to turn it on, Washi at 1,440 px and Sumi at 390 px", async ({
    browser,
    monitored: world,
  }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({
      bypassCSP: true,
      viewport: { width: 1440, height: 1000 },
      reducedMotion: "reduce",
    });
    try {
      const page = await context.newPage();
      world.monitor("");
      const settingsAt = `/s/${world.mira.id}/settings/apps`;
      await signIn(page, world, settingsAt);
      const settings = page.getByRole("dialog", { name: "Settings" });
      const ask = settings.getByRole("switch", { name: "Ask the agent apps for plan usage" });
      await expect(ask).toBeChecked({ timeout: SLOW_MS });
      await page.keyboard.press("Escape");

      await openAgents(page, world);
      const side = page.getByRole("navigation", { name: "Views and projects" });
      const window = page.getByRole("dialog", { name: "Plan usage" });
      const grok = window.locator('[data-part="account"]', { hasText: "Grok" });
      const off = window.locator('[data-part="usage-off"]');
      await side.getByRole("button", { name: "Plan usage" }).click();
      // Asked, Grok's service tells its plan usage, which Grok keeps nowhere of its own.
      await expect(grok).toHaveCount(1, { timeout: SLOW_MS });
      await expect(off).toHaveCount(0);
      await page.keyboard.press("Escape");

      await page.getByRole("link", { name: "Settings" }).click();
      await settings.getByRole("link", { name: "Agent apps" }).click();
      await eachTheme(world, async (theme) => {
        const wide = theme === "washi";
        await page.setViewportSize(
          wide ? { width: 1440, height: 1000 } : { width: 390, height: 900 },
        );
        await ask.scrollIntoViewIfNeeded();
        await picture(page, `ask-on-${theme}-${wide ? "1440" : "390"}.png`);
      });
      await page.setViewportSize({ width: 1440, height: 1000 });
      await settings.locator("label", { hasText: "Ask the agent apps for plan usage" }).click();
      await expect(ask).not.toBeChecked();
      await page.keyboard.press("Escape");

      await side.getByRole("button", { name: "Plan usage" }).click();
      await expect(off).toHaveText(
        "Asking the agent apps is off, so this is only what Claude Code and Codex saved themselves, and it can be hours old. Turn it on in Settings",
      );
      // The monitor started again without asking: Grok's account is gone, Claude Code's stays.
      await expect(grok).toHaveCount(0, { timeout: SLOW_MS });
      await expect(
        window.locator('[data-part="account"]', { hasText: "Claude Code" }),
      ).not.toHaveCount(0);
      await eachTheme(world, async (theme) => {
        const wide = theme === "washi";
        await page.setViewportSize(
          wide ? { width: 1440, height: 1000 } : { width: 390, height: 900 },
        );
        await picture(page, `ask-off-usage-${theme}-${wide ? "1440" : "390"}.png`);
      });

      // The link lands on the switch: in view and focused, also below the fold of a phone.
      const lands = async (size: { width: number; height: number }) => {
        await page.setViewportSize(size);
        await off.getByRole("link", { name: "Turn it on in Settings" }).click();
        await expect(ask).toBeFocused({ timeout: SLOW_MS });
        await expect(ask).not.toBeChecked();
        await expect(settings.locator('[data-setting="ask-usage"]')).toBeInViewport();
      };
      // Settings took Plan usage's place: closing it brings Plan usage back.
      const close = async () => {
        await settings.getByRole("button", { name: "Close", exact: true }).click();
        await expect(settings).toBeHidden();
        await expect(window).toBeVisible();
      };
      // On a short screen the switch stands below the fold until the link brings it up.
      await lands({ width: 390, height: 320 });
      await close();
      await eachTheme(world, async (theme) => {
        const wide = theme === "washi";
        await lands(wide ? { width: 1440, height: 1000 } : { width: 390, height: 900 });
        await picture(page, `ask-off-${theme}-${wide ? "1440" : "390"}.png`);
        await close();
      });
    } finally {
      await world.machine("agents.ask_usage", null);
      await context.close();
    }
  });
});

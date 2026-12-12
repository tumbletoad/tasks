// What the e2e tests do and read on the page: the sign-in, the space a tab shows, a task's card,
// CSP violations, and the screens tests' pictures and axe scans. Tests only.
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import {
  expect,
  test,
  type APIResponse,
  type Locator,
  type Page,
  type Request,
  type Response,
  type Route,
} from "@playwright/test";
import { realHome } from "../../packages/testkit/src/real-home.ts";
import { clockPaused } from "./fixture.ts";
import { SLOW_MS, type World } from "./world.ts";

/**
 * The key that puts a text field's caret at the end of its line, as the browser's own editing binds
 * it on this machine: Firefox on macOS scrolls the page on End.
 */
export const LINE_END = process.platform === "darwin" ? "Meta+ArrowRight" : "End";

/** The key that moves focus on to links too: Safari's Tab passes them by default, Option+Tab does not. */
export const linkTab = (page: Page): string =>
  page.context().browser()?.browserType().name() === "webkit" ? "Alt+Tab" : "Tab";

/** The page's Ctrl: Meta where it takes its machine for a Mac (keymap.ts, isMac). */
export const modOf = (page: Page): Promise<"Control" | "Meta"> =>
  page.evaluate(() => {
    const platform =
      (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
        ?.platform ?? navigator.platform;
    return /mac|iphone|ipad/i.test(platform) ? "Meta" : "Control";
  });

/**
 * The top field switched to the quick add, where a title and Enter add a task. The field searches
 * until a person switches it, or holds a draft from before.
 */
export async function quickAdd(page: Page): Promise<Locator> {
  const field = page.getByRole("textbox", { name: "New task" });
  const search = page.getByRole("textbox", { name: "Search" });
  await expect(field.or(search)).toBeVisible();
  if (await search.isVisible())
    await page.getByRole("button", { name: "Quick add", exact: true }).click();
  return field;
}

/** What can make a sign-in link: every world. */
interface SignsIn {
  signInUrl(to: string): Promise<string>;
}

const isRedeem = (request: Request) => request.url().endsWith("/api/v1/auth/redeem");

/**
 * Opens `to` through a fresh sign-in link. A refused sign-in fails here, saying how: the answer's
 * status and reason, or the failure on the way, and how long after the code was made, so a
 * failure on CI names its cause. Returns the page's response.
 */
export async function signIn(page: Page, world: SignsIn, to: string): Promise<Response | null> {
  const made = Date.now();
  const url = await world.signInUrl(to);
  let stop: () => void = () => undefined;
  const refused = new Promise<string | undefined>((resolve) => {
    const answered = (response: Response) => {
      if (!isRedeem(response.request())) return;
      stop();
      if (response.status() === 200) {
        resolve(undefined);
        return;
      }
      const after = Date.now() - made;
      void response
        .json()
        .catch(() => undefined)
        .then((body: unknown) => {
          const error = (
            body as { error?: { code?: unknown; data?: { reason?: unknown } } } | undefined
          )?.error;
          const why = [error?.code, error?.data?.reason].filter((w) => typeof w === "string");
          resolve(`answered ${String(response.status())} ${why.join(" ")}, ${String(after)} ms`);
        });
    };
    const failed = (request: Request) => {
      if (!isRedeem(request)) return;
      stop();
      const after = Date.now() - made;
      resolve(`failed on the way (${request.failure()?.errorText ?? "?"}), ${String(after)} ms`);
    };
    page.on("response", answered);
    page.on("requestfailed", failed);
    stop = () => {
      page.off("response", answered);
      page.off("requestfailed", failed);
    };
  });
  const response = await page.goto(url);
  // A page that never asks (one already signed in) leaves it to the steps that follow.
  let cancel: () => void = () => undefined;
  const why = await Promise.race([
    refused,
    new Promise<undefined>((resolve) => {
      const handle = setTimeout(resolve, SLOW_MS);
      cancel = () => {
        clearTimeout(handle);
      };
    }),
  ]);
  cancel();
  stop();
  if (why !== undefined) throw new Error(`The sign-in was refused: ${why} after its code was made`);
  // The 200 comes before the page has read its body and kept the token; the page draws only
  // after that (main.tsx), so a goto before its first child would land signed out.
  await page.locator("#root > *").first().waitFor({ state: "attached", timeout: SLOW_MS });
  return response;
}

/**
 * The service's own answer to a request a test intercepts. The test's client keeps its connections
 * and the service closes an idle one after a few seconds: a request that goes out on one closed
 * in that moment is reset before the service reads it, and is sent again.
 */
export const answerOf = (route: Route): Promise<APIResponse> => route.fetch({ maxRetries: 3 });

/** The space switcher of the sidebar that is on screen, which names the tab's space. */
export function spaceSwitcher(page: Page, name: string): Locator {
  return page.getByRole("button", { name: `Space ${name}. Switch space` });
}

/**
 * Waits until the tab shows `name`'s space, live, with every face of the page loaded: a face
 * arrives after the first text that needs it, and a box measured before it is another width once
 * it is in. Every face, not only those loading now: the mono face or another script's face is
 * first asked for when its text appears, later in the test.
 */
export async function showsSpace(page: Page, name: string): Promise<void> {
  await expect(spaceSwitcher(page, name)).toBeVisible();
  await page.evaluate(async () => {
    await Promise.all([...document.fonts].map((face) => face.load()));
  });
}

/** Opens More in a side menu, where the lists a person needs less often stand, unless it is open. */
export async function showMore(menu: Locator): Promise<void> {
  const more = menu.locator('[data-part="more"]');
  if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
}

/** A task's window over the view, by the task's reference: there is one at a time. */
export function taskWindow(page: Page, ref: string): Locator {
  return page.locator(`[data-part="window-dialog"][data-ref="${ref}"]`);
}

/** What finds the prompt bar's field, where a note or a request is typed. */
export const PROMPT_FIELD = '[data-part="composer"]';

/** The prompt bar's field in `scope`. */
export function promptField(scope: Page | Locator): Locator {
  return scope.locator(PROMPT_FIELD);
}

/** The words the prompt bar's `field` holds, exactly: a file's chip as `[](attachment:<slot>)`. */
function promptWords(field: Locator): Promise<string> {
  return field.evaluate((root) => {
    let text = "";
    const walk = (node: Node) => {
      if (node instanceof HTMLElement && node.dataset["slot"] !== undefined) {
        text += `[](attachment:${node.dataset["slot"]})`;
        return;
      }
      if (node.nodeType === Node.TEXT_NODE) text += node.textContent ?? "";
      for (const child of node.childNodes) walk(child);
    };
    walk(root);
    return text;
  });
}

/** Waits until the prompt bar's `field` holds exactly `words`, or words that match them. */
export async function expectWords(
  field: Locator,
  words: string | RegExp,
  options: { readonly timeout?: number } = {},
): Promise<void> {
  const poll = expect.poll(() => promptWords(field), options);
  await (typeof words === "string" ? poll.toBe(words) : poll.toMatch(words));
}

/**
 * Opens a task's window through its link, signed in, and waits for its thread: its notes,
 * sessions and runs are drawn. Returns the window.
 */
export async function openTask(page: Page, world: World, ref: string): Promise<Locator> {
  await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
  await showsSpace(page, world.mira.name);
  const window = taskWindow(page, ref);
  await expect(window).toBeVisible({ timeout: SLOW_MS });
  await threadDrawn(window);
  return window;
}

/**
 * Opens a task's window from its row in the view on screen, as a click on its title does, and
 * waits for its thread. Returns the window.
 */
export async function openRow(page: Page, ref: string): Promise<Locator> {
  await page.locator(`main li[data-task="${ref}"] [data-part="title"]`).click();
  const window = taskWindow(page, ref);
  await expect(window).toBeVisible({ timeout: SLOW_MS });
  await threadDrawn(window);
  return window;
}

/**
 * A task as the person meets it: its row in the view, and its window while that is open. A part of
 * either is found in it: the row's title, star and tile, the window's facts, composer and thread.
 */
export function taskOn(page: Page, ref: string): Locator {
  return page.locator(
    `main li[data-task="${ref}"], [data-part="window-dialog"][data-ref="${ref}"]`,
  );
}

/** A fact's chip under a task window's title: status, priority, effort, due or place. */
export function chip(window: Locator, part: string): Locator {
  return window.getByRole("group", { name: "Facts" }).locator(`[data-part="${part}"]`);
}

/** Chooses a fact in a task's window as a person does: a click on its chip, then on the choice. */
export async function choose(window: Locator, part: string, name: string): Promise<void> {
  await chip(window, part).click();
  await window.page().getByRole("menuitemradio", { name, exact: true }).click();
}

/** The projects in a task window's path, top first: none when the task is in no project. */
export function pathOf(window: Locator): Locator {
  return window.locator('[data-part="window-path"] [data-part="project-open"]');
}

/** Moves the task of an open window to the Trash, through the window's menu. */
export async function trashFrom(window: Locator): Promise<void> {
  await window.locator('[data-part="window-menu"]').click();
  await window.page().getByRole("menuitem", { name: "Move to Trash" }).click();
}

/** Waits for an open window's thread: its notes, sessions and runs are drawn. */
export async function threadDrawn(window: Locator): Promise<void> {
  await expect(
    window.getByRole("list", { name: "Updates" }).or(window.getByText("Nothing logged yet.")),
  ).toBeVisible({ timeout: SLOW_MS });
}

/**
 * Holds every call of a service operation until `release`, so a test sees the page as a slow
 * connection shows it, with no time assumed. With `"answer"` the call reaches the service and only
 * its answer is held: a write still on its way as the page reloads, which WebKit would otherwise
 * drop before it left the page.
 */
export async function hold(
  page: Page,
  op: string,
  what: "call" | "answer" = "call",
): Promise<() => Promise<void>> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const url = `**/api/v1/op/${op}`;
  const held: Promise<void>[] = [];
  await page.route(url, (route) => {
    held.push(
      what === "call"
        ? gate.then(() => route.continue())
        : route.fetch().then(async (response) => {
            await gate;
            await route.fulfill({ response });
          }),
    );
  });
  return async () => {
    release();
    await Promise.all(held);
    await page.unroute(url);
  };
}

/**
 * Holds every read of a file's bytes, and every question of what a file is, until `release`: a
 * slow connection, where a text that had to ask would draw nothing for its files first. After it,
 * both go at once.
 */
export async function holdReads(page: Page): Promise<() => Promise<void>> {
  const held: Route[] = [];
  let open = false;
  const gate = (route: Route) => {
    if (open) void route.continue();
    else held.push(route);
  };
  await page.route("**/api/v1/files/read", gate);
  await page.route("**/api/v1/op/file.list", gate);
  return async () => {
    open = true;
    for (const route of held.splice(0)) await route.continue();
  };
}

/**
 * Notes where each link and button drawn in `scope` stands in the window. The check it returns
 * names each one that has moved since, or was drawn then and is gone: what a click aimed at it
 * would miss.
 */
export async function drawnNow(scope: Locator): Promise<() => Promise<string[]>> {
  const key = `drawn${String(Math.random()).slice(2)}`;
  await scope.evaluate((root, key) => {
    const seen = new Map<Element, string>();
    for (const e of root.querySelectorAll("a, button")) {
      const r = e.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) seen.set(e, `${String(r.x)},${String(r.y)}`);
    }
    (window as unknown as Record<string, unknown>)[key] = seen;
  }, key);
  return () =>
    scope.evaluate((_, key) => {
      const seen = (window as unknown as Record<string, Map<Element, string> | undefined>)[key];
      const moved: string[] = [];
      for (const [e, was] of seen ?? []) {
        const r = e.getBoundingClientRect();
        const now = e.isConnected ? `${String(r.x)},${String(r.y)}` : "gone";
        const name = e.getAttribute("data-part") ?? e.getAttribute("aria-label") ?? e.textContent;
        if (now !== was) moved.push(`${name}: ${was} -> ${now}`);
      }
      return moved;
    }, key);
}

/** Records every CSP violation the page reports, from before its first script runs. */
export async function watchViolations(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { violations: string[] }).violations = seen;
    document.addEventListener("securitypolicyviolation", (event) => {
      seen.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
}

export const violations = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { violations?: string[] }).violations ?? []);

/**
 * Whether this browser takes the pictures, runs axe and repeats a screen in Washi: Chromium does.
 * A theme changes colours only and axe reads the same page in both engines, while text widths and
 * overlays are the engine's own, so Firefox runs every width and layout check, in Sumi.
 */
export const pictures = (): boolean => test.info().project.name === "chromium";

type Theme = "sumi" | "washi";

/**
 * Runs `run` with each theme set as this machine's, by default the ones a screens test goes
 * through in this browser (see `pictures`), and puts the machine's own theme back after, also
 * when `run` fails: the tests of a file share its service and start from its theme.
 */
export async function eachTheme<T extends Theme | "system" = Theme>(
  world: Pick<World, "machine">,
  run: (theme: T) => Promise<void>,
  list?: readonly T[],
): Promise<void> {
  const shown: readonly (Theme | "system")[] = list ?? (pictures() ? ["sumi", "washi"] : ["sumi"]);
  try {
    for (const theme of shown as readonly T[]) {
      await world.machine("ui.theme", theme);
      await run(theme);
    }
  } finally {
    await world.machine("ui.theme", null);
  }
}

/** The home folder as text on the page names it, with either slash. */
const HOME = new RegExp(
  realHome()
    .split(/[\\/]/)
    .filter((part) => part !== "")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("[\\\\/]"),
  "i",
);

/** Waits until every movement of the page that ends has ended: the page as a person sees it. */
export async function atRest(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => Number.isFinite(Number(a.effect?.getComputedTiming().endTime)))
        .map((a) => a.finished.catch(() => undefined)),
    ).then(() => undefined),
  );
}

/** An `as_of`'s place in the space's history: its epoch, then its sequence number. */
const placeOf = (asOf: string): readonly [number, number] => {
  const [epoch = "", seq = ""] = asOf.split(".");
  return [Number(epoch), Number(seq)];
};

/**
 * Waits until the page's rows show everything the service holds in `space`, so a press lands on
 * the list as it stands. On a paused page clock it moves the clock a frame at a time, which is
 * what lets the page draw.
 */
export async function caughtUp(page: Page, world: World, space: string): Promise<void> {
  const { as_of } = (await world.op(space, "space.status", {})) as { as_of: string };
  const [epoch, seq] = placeOf(as_of);
  await expect
    .poll(
      async () => {
        if (clockPaused(page.clock)) await page.clock.runFor(16);
        const shown = await page.locator("#main").getAttribute("data-as-of");
        if (shown === null) return false;
        const [shownEpoch, shownSeq] = placeOf(shown);
        return shownEpoch > epoch || (shownEpoch === epoch && shownSeq >= seq);
      },
      { message: `the page shows the space as of ${as_of}`, timeout: SLOW_MS },
    )
    .toBe(true);
}

/** Stops the page's clock, installed before, where it is now: its timers wait for `resume`. */
export async function stopClock(page: Page): Promise<void> {
  for (;;) {
    const now = await page.evaluate(() => Date.now());
    try {
      await page.clock.pauseAt(now + 1);
      return;
    } catch (error) {
      // The clock moved on between the read and the pause: read it again.
      if (!String(error).includes("past")) throw error;
    }
  }
}

/**
 * The facts on the page split over two lines though they fit on one (`facts` in base.css), by
 * their text: a fact that does not fit on the rest of its line moves to the next one whole. Its
 * width on one line, its dot included, is measured with wrapping held off for a moment.
 */
export async function splitFacts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const split: string[] = [];
    for (const line of document.querySelectorAll<HTMLElement>(".facts")) {
      const style = getComputedStyle(line);
      const room =
        line.clientWidth -
        parseFloat(style.paddingInlineStart) -
        parseFloat(style.paddingInlineEnd);
      for (const fact of line.children) {
        if (!(fact instanceof HTMLElement)) continue;
        // Its text's lines: a mark beside the text is not a line of its own.
        const rects: DOMRect[] = [];
        const walker = document.createTreeWalker(fact, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(node);
          rects.push(...range.getClientRects());
        }
        rects.sort((a, b) => a.top - b.top);
        const first = rects[0];
        if (first === undefined || rects.every((rect) => rect.top < first.bottom - 2)) continue;
        const kept = fact.style.cssText;
        fact.style.whiteSpace = "nowrap";
        fact.style.flexShrink = "0";
        const whole = fact.getBoundingClientRect().width;
        fact.style.cssText = kept;
        if (whole <= room) split.push(fact.textContent);
      }
    }
    return split;
  });
}

/**
 * Saves `name` in the test's results for review, in the browser that takes pictures. The pictures
 * go to a public pull request, so they hide this machine: what the page marks `data-machine` (its
 * folders, drives and files, and machine names), and any text naming the home folder.
 */
export async function picture(
  target: Page | Locator,
  name: string,
  options: {
    readonly fullPage?: boolean;
    /**
     * The page shows no folder of this machine, only a fixture's under this home of the test's
     * own: no mask, and the home reads as ~, as a person's own does.
     */
    readonly home?: string;
  } = {},
): Promise<void> {
  if (!pictures()) return;
  const { home, ...shot } = options;
  if (home !== undefined) {
    const page = "goto" in target ? target : target.page();
    await page.evaluate(
      (homes) => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          for (const at of homes) node.nodeValue = node.nodeValue?.split(at).join("~") ?? null;
        }
      },
      [...new Set([realpathSync(home), home])],
    );
    const path = test.info().outputPath(name);
    if ("goto" in target) await target.screenshot({ path, ...shot });
    else await target.screenshot({ path });
    return;
  }
  const path = test.info().outputPath(name);
  const page = "goto" in target ? target : target.page();
  // A mask is drawn over everything, so one of the page under an open window would lie across the
  // window: what a window hides is hidden in the picture instead, and only what shows is masked.
  // Through the CSSOM, which the page's CSP allows where a style sheet would be refused.
  const under = '[inert] [data-machine], [aria-hidden="true"] [data-machine]';
  const hide = (shown: boolean) =>
    page.evaluate(
      ([selector, visibility]) => {
        for (const element of document.querySelectorAll<HTMLElement>(selector)) {
          element.style.visibility = visibility;
        }
      },
      [under, shown ? "" : "hidden"] as const,
    );
  const mask = [page.locator(`[data-machine]:not(${under})`), page.getByText(HOME)];
  await hide(false);
  try {
    if ("goto" in target) await target.screenshot({ path, mask, ...shot });
    else await target.screenshot({ path, mask });
  } finally {
    await hide(true);
  }
}

const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

/**
 * axe's violations, one line each, in the parts of the page `include` selects, or in the whole
 * document. axe runs a script of its own, so the page's context must bypass the CSP. The scan runs
 * in the browser that takes the pictures and finds nothing in any other: axe's run crashes
 * Playwright's Firefox page now and then, and what it checks does not differ by browser.
 */
export async function axeFound(
  page: Page,
  include?: readonly string[],
  rules: Readonly<Record<string, { readonly enabled: boolean }>> = {},
): Promise<string[]> {
  if (!pictures()) return [];
  // Contrast is judged on what a person reads, not on a frame of a fade.
  await atRest(page);
  if (!(await page.evaluate(() => "axe" in window))) await page.evaluate(AXE);
  return page.evaluate(
    async ({ include, rules }) => {
      const run = (
        window as unknown as {
          axe: {
            run: (
              context: unknown,
              options: unknown,
            ) => Promise<{ violations: { id: string; nodes: { target: unknown }[] }[] }>;
          };
        }
      ).axe.run;
      const result = await run(include === undefined ? document : { include }, {
        resultTypes: ["violations"],
        rules,
      });
      return result.violations.map(
        (v) => `${v.id}: ${JSON.stringify(v.nodes.map((n) => n.target))}`,
      );
    },
    { include, rules },
  );
}

/** The app's window as the page meets it: a bridge that does nothing asked of it here. */
export function inWindow(): void {
  Object.assign(globalThis, {
    ttasksDesktop: {
      signIn: () => undefined,
      restart: () => undefined,
      onOpen: () => undefined,
      onSettings: () => undefined,
      onNotOpened: () => () => undefined,
      scale: { steps: [1], now: () => 1, set: () => undefined, onChange: () => () => undefined },
      build: null,
    },
  });
}

/**
 * The system's controls where `area` says, in CSS pixels: the room the root's rule gives each end of
 * the row, with these values where the system's `titlebar-area-*` would stand.
 */
export async function controlsAt(page: Page, area: { x: number; width: number }): Promise<void> {
  await page.evaluate((made) => {
    const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]);
    for (const name of ["--k-room-start", "--k-room-end"]) {
      const declared = rules
        .map((rule) => (rule instanceof CSSStyleRule ? rule.style.getPropertyValue(name) : ""))
        .find((value) => value.includes("titlebar-area"));
      if (declared === undefined) throw new Error(`no ${name} from titlebar-area-*`);
      const value = declared
        .replaceAll(/env\(titlebar-area-x[^)]*\)/g, `${String(made.x)}px`)
        .replaceAll(/env\(titlebar-area-width[^)]*\)/g, `${String(made.width)}px`);
      document.documentElement.style.setProperty(name, value);
    }
  }, area);
}

/**
 * How a window's `content` stands to its header, in px from where the header's first ink starts (the
 * path's first word, or the way back on a phone): where its first line starts, and every line set
 * in a few px from that edge. A line starts at its first ink: a text, or an element drawn with a
 * border, an outline in its edge (a pill's), a ground or a picture of its own (taken whole, its
 * insides apart). A line under a switch's or a radio's words is not set in, and a hovered
 * control's ground reaches out past the edge. Left to right only.
 */
export async function insetFromHeader(
  content: Locator,
): Promise<{ readonly first: number; readonly apart: readonly number[] }> {
  const starts = await content.evaluate((root) => {
    const header = root.closest("[data-window]")?.querySelector("header");
    if (header === null || header === undefined) throw new Error("no window header");
    const clear = (colour: string) => colour === "transparent" || colour === "rgba(0, 0, 0, 0)";
    const drawn = (element: Element): boolean => {
      const style = getComputedStyle(element);
      return (
        (parseFloat(style.borderInlineStartWidth) > 0 && style.borderInlineStartStyle !== "none") ||
        !clear(style.backgroundColor) ||
        style.boxShadow.includes("inset") ||
        ["svg", "img", "canvas", "input", "select", "textarea"].includes(
          element.tagName.toLowerCase(),
        )
      );
    };
    const inkOf = (top: Element): DOMRect[] => {
      const ink: DOMRect[] = [];
      const walk = (node: Node): void => {
        if (node.nodeType === Node.TEXT_NODE) {
          if ((node.textContent ?? "").trim() === "") return;
          const range = document.createRange();
          range.selectNodeContents(node);
          ink.push(...[...range.getClientRects()].filter((r) => r.width > 0));
          return;
        }
        if (!(node instanceof Element)) return;
        const box = node.getBoundingClientRect();
        if (box.width === 0 || box.height === 0 || getComputedStyle(node).visibility === "hidden") {
          return;
        }
        if (node !== top && drawn(node)) {
          ink.push(box);
          return;
        }
        for (const child of node.childNodes) walk(child);
      };
      walk(top);
      return ink;
    };
    const edge = Math.min(...inkOf(header).map((r) => r.left));
    const ink = inkOf(root);
    // A line is the ink that shares its height: the first of it in the page's order begins it.
    const lines: { top: number; bottom: number; left: number }[] = [];
    for (const r of [...ink].sort((a, b) => a.top - b.top)) {
      const line = lines.find((l) => r.top < l.bottom - 2 && r.bottom > l.top + 2);
      if (line === undefined) lines.push({ top: r.top, bottom: r.bottom, left: r.left });
      else {
        line.top = Math.min(line.top, r.top);
        line.bottom = Math.max(line.bottom, r.bottom);
        line.left = Math.min(line.left, r.left);
      }
    }
    return lines.map((l) => Math.round(l.left - edge));
  });
  return {
    first: starts[0] ?? NaN,
    apart: starts.filter((start) => start > 1 && start < 24),
  };
}

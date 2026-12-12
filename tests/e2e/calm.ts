// What the calm-page tests measure: a page that stands still, and where each thing in view that
// shows the person something stands. Tests only.
import type { Page } from "@playwright/test";
import { atRest } from "./page.ts";
import type { World } from "./world.ts";

/** The demo's ID in a world that has it. */
export const demoOf = (world: World): string => {
  if (world.demo === undefined) throw new Error("the world has no demo");
  return world.demo.id;
};

/**
 * Stands still as a person sees it: every face loaded and every movement that ends ended. A scroll
 * bar that comes with the content takes no width here: it is a limit of its own, not these tests'.
 */
export async function standing(page: Page): Promise<void> {
  await page.evaluate(async () => {
    if (
      !document.adoptedStyleSheets.some((sheet) => sheet.cssRules[0]?.cssText.includes("scrollbar"))
    ) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync("* { scrollbar-width: none }");
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }
    await Promise.all([...document.fonts].map((face) => face.load()));
  });
  await atRest(page);
}

/** A thing in view that moved: what it shows, where it stood, and how far it went. */
export interface Moved {
  readonly what: string;
  readonly top: number;
  readonly bottom: number;
  readonly dx: number;
  readonly dy: number;
}

/**
 * Notes where each thing in view that shows the person something stands. The check it returns
 * names each one still on the page that moved more than a pixel since.
 */
export async function inView(page: Page): Promise<() => Promise<Moved[]>> {
  await page.evaluate(() => {
    const seen = new Map<Element, { x: number; y: number; bottom: number }>();
    for (const e of document.querySelectorAll("a, button, input, h1, h2, h3, li, p, [data-part]")) {
      const r = e.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) continue;
      if (getComputedStyle(e).visibility === "hidden") continue;
      if (e.textContent.trim() === "" && e.querySelector("svg, img") === null) continue;
      seen.set(e, { x: r.x, y: r.y, bottom: r.bottom });
    }
    (window as unknown as { stood: typeof seen }).stood = seen;
  });
  return () =>
    page.evaluate(() => {
      const seen = (
        window as unknown as { stood: Map<Element, { x: number; y: number; bottom: number }> }
      ).stood;
      const moved: Moved[] = [];
      for (const [e, was] of seen) {
        if (!e.isConnected) continue;
        const r = e.getBoundingClientRect();
        if (Math.abs(r.x - was.x) <= 1 && Math.abs(r.y - was.y) <= 1) continue;
        const what =
          e.getAttribute("data-part") ??
          e.getAttribute("aria-label") ??
          e.textContent.trim().slice(0, 40);
        moved.push({
          what: `${e.tagName.toLowerCase()} ${what}`,
          top: Math.round(was.y),
          bottom: Math.round(was.bottom),
          dx: Math.round(r.x - was.x),
          dy: Math.round(r.y - was.y),
        });
      }
      return moved;
    });
}

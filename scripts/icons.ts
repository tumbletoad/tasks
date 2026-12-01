// `pnpm icons`: writes the product's icons from the gate (packages/brand/src/gate.ts) into
// packages/brand/icons/: the Sumi tile as SVG and as one PNG per size in ICON_SIZES (the heavier
// cut at 32 px and below), the favicon that follows the system's light or dark, and the name (the
// gate with "asks") in ink, in paper and following the system, its letters as outlines of Inter,
// the page's own face, so the files need no font. The PNGs are
// rendered with Playwright's headless Chromium. Run it after changing a measure and commit what it
// wrote: the build reads these and never draws.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "@playwright/test";
import * as fontkit from "fontkit";
import {
  cutFor,
  markSvg,
  REGULAR,
  SMALL,
  tileSvg,
  WORDMARK,
  wordmarkEm,
  wordmarkSvg,
  type GateMeasures,
  type WordmarkLetters,
} from "../packages/brand/src/gate.ts";
import {
  FAVICON_SVG,
  ICON_SIZES,
  ICON_SVG,
  iconPng,
  wordmarkFile,
} from "../packages/brand/src/icons.ts";

/** Inter, as the page loads it: the variable font, whose weight is set per cut. */
const INTER = createRequire(new URL("../packages/web/package.json", import.meta.url)).resolve(
  "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
);

const tenth = (text: string): string =>
  text.replace(/-?\d+\.\d+/g, (n) => String(Math.round(Number(n) * 10) / 10));

/** "asks" in Inter at `weight`, on the gate's baseline from `tuck`, as outlines. */
function letters(p: GateMeasures, weight: number, tuck: number): WordmarkLetters {
  const font = (fontkit.create(readFileSync(INTER)) as fontkit.Font).getVariation({ wght: weight });
  const em = wordmarkEm(p, font.capHeight / font.unitsPerEm);
  const scale = em / font.unitsPerEm;
  const run = font.layout("asks");
  let pen = 0;
  const d = run.glyphs
    .map((glyph, i) => {
      const at = tuck + pen * scale;
      pen += run.positions[i]?.xAdvance ?? glyph.advanceWidth;
      return glyph.path.scale(scale, -scale).translate(at, p.foot).toSVG();
    })
    .join("");
  return { d: tenth(d), end: tuck + pen * scale };
}

writeFileSync(ICON_SVG, tileSvg(REGULAR, "sumi"));
writeFileSync(FAVICON_SVG, markSvg(SMALL, "auto"));
for (const cut of ["regular", "small"] as const) {
  const p = cut === "regular" ? REGULAR : SMALL;
  const set = letters(p, WORDMARK[cut].weight, WORDMARK[cut].tuck);
  for (const fill of ["ink", "paper", "auto"] as const) {
    writeFileSync(wordmarkFile(cut, fill), wordmarkSvg(p, set, fill));
  }
}
const browser = await chromium.launch();
try {
  for (const size of ICON_SIZES) {
    const svg = tileSvg(cutFor(size), "sumi");
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}</style><img src="${src}" width="${String(size)}" height="${String(size)}">`,
    );
    await page
      .locator("img")
      .evaluate((img) => (img as unknown as { decode(): Promise<void> }).decode());
    const png = await page.screenshot({ omitBackground: true });
    writeFileSync(iconPng(size), png);
    await page.close();
  }
} finally {
  await browser.close();
}

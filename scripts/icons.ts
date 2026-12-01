// `pnpm icons`: writes the product's icons from the gate (packages/brand/src/gate.ts) into
// packages/brand/icons/: the Sumi tile as SVG and as one PNG per size in ICON_SIZES (the heavier
// cut at 32 px and below), and the favicon that follows the system's light or dark. The PNGs are
// rendered with Playwright's headless Chromium. Run it after changing a measure and commit what it
// wrote: the build reads these and never draws.
import { writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { cutFor, markSvg, REGULAR, SMALL, tileSvg } from "../packages/brand/src/gate.ts";
import { FAVICON_SVG, ICON_SIZES, ICON_SVG, iconPng } from "../packages/brand/src/icons.ts";

writeFileSync(ICON_SVG, tileSvg(REGULAR, "sumi"));
writeFileSync(FAVICON_SVG, markSvg(SMALL, "auto"));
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

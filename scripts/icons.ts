// `pnpm icons`: renders packages/brand/icons/icon.svg into the PNGs beside it, one per size in
// ICON_SIZES, with Playwright's headless Chromium. Run it after changing the SVG and commit the
// PNGs: the build reads them and never renders.
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { ICON_SIZES, ICON_SVG, iconPng } from "../packages/brand/src/icons.ts";

const svg = readFileSync(ICON_SVG, "utf8");
const browser = await chromium.launch();
try {
  for (const size of ICON_SIZES) {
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

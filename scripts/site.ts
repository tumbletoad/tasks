// `pnpm site`: puts the files the site (site/) shares with the product into it, from where they
// live: the name and the favicon from packages/brand, Inter and its licence as the page has them,
// and the themes' colours as the page's own stylesheet states them. Run it after any of those
// changed and commit what it wrote; site.test.ts fails while a copy is stale.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FAVICON_SVG, iconPng, wordmarkFile } from "../packages/brand/src/icons.ts";
import { makeDir, stageFile } from "../packages/files/src/index.ts";
import { shippedThemeCss } from "../packages/web/src/theme/themes.ts";

export const SITE = fileURLToPath(new URL("../site/", import.meta.url));

const inter = (file: string): string =>
  createRequire(new URL("../packages/web/package.json", import.meta.url)).resolve(
    `@fontsource-variable/inter/${file}`,
  );

/** Each copy's path in site/, with what it holds. */
export function siteCopies(): Map<string, Buffer | string> {
  return new Map<string, Buffer | string>([
    ["brand/wordmark-ink.svg", readFileSync(wordmarkFile("regular", "ink"))],
    ["brand/wordmark-paper.svg", readFileSync(wordmarkFile("regular", "paper"))],
    ["brand/favicon.svg", readFileSync(FAVICON_SVG)],
    ["brand/icon-192.png", readFileSync(iconPng(192))],
    [
      "fonts/inter-latin-wght-normal.woff2",
      readFileSync(inter("files/inter-latin-wght-normal.woff2")),
    ],
    ["fonts/LICENSE-Inter.txt", readFileSync(inter("LICENSE"))],
    ["theme.css", shippedThemeCss()],
  ]);
}

if (import.meta.main) {
  for (const [path, data] of siteCopies()) {
    const to = join(SITE, path);
    makeDir(dirname(to), "umask");
    stageFile(to, data, 0o644).replace();
  }
}

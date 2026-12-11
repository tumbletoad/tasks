// `pnpm site`: puts the files the site (site/) shares with the product into it, from where they
// live: the name and the favicon from packages/brand, Inter and its licence as the page has them,
// the themes' colours as the page's own stylesheet states them, and the user docs (docs/user/) and
// the licence (LICENSE) as pages. From the list of the site's pages it writes each page's one
// address and card into its head, the sitemap and robots.txt, and it draws the card when the one
// the pages name is missing.
// Run it after any of those changed and commit what it wrote; site.test.ts fails while a copy is
// stale. site/docs/ is all written here: a file in it that the docs no longer give goes.
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { format, resolveConfig } from "prettier";
import { FAVICON_SVG, iconPng, wordmarkFile } from "../packages/brand/src/icons.ts";
import { makeDir, stageFile } from "../packages/files/src/index.ts";
import { shippedThemeCss } from "../packages/web/src/theme/themes.ts";
import { docsPages, licencePage } from "./site-docs.ts";
import { SITE } from "./site-host.ts";
import { CARD, inter, ROBOTS, shareTags, sitemap, unescape } from "./site-share.ts";

/** The pages written by hand. Every other page of the site is the licence or a page of the docs. */
const BY_HAND = ["index.html", "install.html"];

/** The part of a page's head written by hand that `pnpm site` writes: from this line to `</head>`. */
const WRITTEN =
  /(\n *<!-- From here to the end of the head, pnpm site writes[^\n]*-->)[\s\S]*?(\n *<\/head>)/;

/** A page written by hand, with the part of its head that `pnpm site` writes as it is now. */
async function byHand(file: string): Promise<string> {
  const at = join(SITE, file);
  const html = readFileSync(at, "utf8");
  const title = /<title>([^<]*)<\/title>/.exec(html)?.[1];
  const description = /<meta\s+name="description"\s+content="([^"]*)"/.exec(html)?.[1];
  if (title === undefined || description === undefined || !WRITTEN.test(html)) {
    throw new Error(
      `site/${file} needs a <title>, a description and the line where pnpm site writes`,
    );
  }
  const tags = shareTags({ file, title: unescape(title), description: unescape(description) });
  const written = html.replace(
    WRITTEN,
    (_, from: string, end: string) => `${from}${tags.map((tag) => `\n    ${tag}`).join("")}${end}`,
  );
  return format(written, { ...(await resolveConfig(at)), filepath: at });
}

/** Each file `pnpm site` writes, by its path in site/, with what it holds; the docs are read from `root`. */
export async function siteCopies(root?: string): Promise<Map<string, Buffer | string>> {
  const docs = docsPages(root);
  /** The site's pages: the ones written by hand, then the docs'. The 404 page is none of them. */
  const pages = [
    ...BY_HAND,
    "licence.html",
    ...[...docs.keys()].filter((path) => /^docs\/.*\.html$/.test(path)),
  ];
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
    ...docs,
    ["licence.html", licencePage()],
    ...(await Promise.all(BY_HAND.map(async (file) => [file, await byHand(file)] as const))),
    ["sitemap.xml", sitemap(pages)],
    ["robots.txt", ROBOTS],
  ]);
}

/** The files in site/docs/, by their paths in site/. */
export const docsFolderFiles = (): string[] =>
  (existsSync(join(SITE, "docs"))
    ? readdirSync(join(SITE, "docs"), { recursive: true, withFileTypes: true })
    : []
  )
    .filter((entry) => entry.isFile())
    .map((entry) => relative(SITE, join(entry.parentPath, entry.name)).replaceAll("\\", "/"));

/** The cards in site/brand/, by their paths in site/. */
export const cardFiles = (): string[] =>
  readdirSync(join(SITE, "brand"))
    .filter((name) => /^card-.*\.png$/.test(name))
    .map((name) => `brand/${name}`);

/** The card as Chromium draws it, at its own size. */
async function drawCard(): Promise<Buffer> {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: CARD.width, height: CARD.height },
      deviceScaleFactor: 1,
    });
    await page.setContent(CARD.html);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await document.querySelector("img")?.decode();
    });
    return await page.screenshot();
  } finally {
    await browser.close();
  }
}

if (import.meta.main) {
  const copies = await siteCopies();
  for (const path of docsFolderFiles()) if (!copies.has(path)) rmSync(join(SITE, path));
  if (!existsSync(join(SITE, CARD.file))) copies.set(CARD.file, await drawCard());
  for (const [path, data] of copies) {
    const to = join(SITE, path);
    makeDir(dirname(to), "umask");
    stageFile(to, data, 0o644).replace();
  }
  // An earlier card goes only now: until the new one is written, the committed pages name it.
  for (const path of cardFiles()) if (path !== CARD.file) rmSync(join(SITE, path));
}

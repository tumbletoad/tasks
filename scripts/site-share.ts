// How a page of the site is found and shared: its one address, the card a chat app or a social site
// shows for a link to it, and the sitemap and robots.txt that lead a search engine to every page. A
// page's one address has no `.html`; the host answers it and sends the file's own address there, so
// the links between the pages and the product's links to `<page>.html#<heading>` keep working.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { PRODUCT_NAME, WEBSITE } from "../packages/brand/src/index.ts";
import { wordmarkFile } from "../packages/brand/src/icons.ts";
import { WASHI } from "../packages/brand/src/palette.ts";

export const escape = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export const unescape = (text: string): string =>
  text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");

/** A file of Inter, the page's face, as the web package has it. */
export const inter = (file: string): string =>
  createRequire(new URL("../packages/web/package.json", import.meta.url)).resolve(
    `@fontsource-variable/inter/${file}`,
  );

export const SITE_URL = `https://${WEBSITE}`;

/** A page's one address, from its file in site/: without `.html`, and a folder's index as the folder. */
export const addressOf = (file: string): string =>
  `${SITE_URL}/${file.replace(/(^|\/)index\.html$/, "$1").replace(/\.html$/, "")}`;

/** The start page, whose lead is the card's line. */
const START = new URL("../site/index.html", import.meta.url);

/** What TTasks is, in one line: the start page's lead. */
function cardLine(): string {
  const lead = /<p class="(?:[^"]* )?lead(?: [^"]*)?">([^<]+)<\/p>/.exec(
    readFileSync(START, "utf8"),
  )?.[1];
  if (lead === undefined)
    throw new Error('site/index.html has no <p class="lead">: the card\'s line');
  return unescape(lead.replace(/\s+/g, " ").trim());
}

/**
 * The one card for every page, drawn for Washi: the name as the product draws it, and the line that
 * says what TTasks is, in the middle, where a chat app that crops it to a square still shows them.
 * `html` is the page Chromium draws it from; the file's name carries its hash, so a changed drawing
 * is a new file that a chat app has not kept from before.
 */
function card() {
  const width = 1200;
  const height = 630;
  const line = cardLine();
  const data = (type: string, file: string) =>
    `data:${type};base64,${readFileSync(file).toString("base64")}`;
  const html = `<!doctype html>
<html>
  <head>
    <style>
      @font-face {
        font-family: Inter;
        font-weight: 100 900;
        src: url(${data("font/woff2", inter("files/inter-latin-wght-normal.woff2"))}) format("woff2");
      }
      html,
      body {
        margin: 0;
      }
      body {
        box-sizing: border-box;
        width: ${String(width)}px;
        height: ${String(height)}px;
        padding: 0 120px 24px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 56px;
        background: ${WASHI.tokens.bg};
        color: ${WASHI.tokens.text};
        font: 450 50px/1.3 Inter;
        letter-spacing: -0.01em;
        text-align: center;
        text-wrap: balance;
      }
      img {
        width: 560px;
      }
      p {
        margin: 0;
      }
    </style>
  </head>
  <body>
    <img src="${data("image/svg+xml", wordmarkFile("regular", "ink"))}" alt="" />
    <p>${escape(line)}</p>
  </body>
</html>
`;
  const hash = createHash("sha256").update(html).digest("hex").slice(0, 12);
  return { width, height, html, file: `brand/card-${hash}.png`, alt: `${PRODUCT_NAME}. ${line}` };
}

export const CARD = card();

/** A page of the site in the list of its pages: its file in site/, and its title and description as text. */
interface SharedPage {
  readonly file: string;
  readonly title: string;
  readonly description: string;
}

/** The tags of a page's head that give its one address and its card. */
export function shareTags({ file, title, description }: SharedPage): string[] {
  const meta = (key: "property" | "name", name: string, content: string) =>
    `<meta ${key}="${name}" content="${escape(content)}" />`;
  return [
    `<link rel="canonical" href="${addressOf(file)}" />`,
    meta("property", "og:type", "website"),
    meta("property", "og:site_name", PRODUCT_NAME),
    meta("property", "og:url", addressOf(file)),
    meta("property", "og:title", title),
    ...(description === "" ? [] : [meta("property", "og:description", description)]),
    meta("property", "og:image", `${SITE_URL}/${CARD.file}`),
    meta("property", "og:image:width", String(CARD.width)),
    meta("property", "og:image:height", String(CARD.height)),
    meta("property", "og:image:alt", CARD.alt),
    meta("name", "twitter:card", "summary_large_image"),
  ];
}

/** The sitemap: each page's one address. */
export const sitemap = (files: readonly string[]): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${files.map((file) => `  <url><loc>${addressOf(file)}</loc></url>\n`).join("")}</urlset>
`;

/** Every page may be read, and the sitemap lists them. */
export const ROBOTS = `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}/sitemap.xml\n`;

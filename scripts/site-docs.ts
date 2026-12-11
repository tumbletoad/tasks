// The user docs (docs/user/, plain GitHub Markdown) as pages of the site, in its look: the docs'
// contents beside each page, the previous and next page below it. README.md is the index: its links
// to the other pages, in order, are the contents and the reading order, and its `## ` headings
// group them. Links between pages are relative `.md` links, so the same files read well on GitHub;
// a relative link to a file the site does not render stops the build, so no page ships a dead link.
// Also, in the same frame, the licence (the repository's LICENSE, word for word), so its address is
// the site's own, and the page every host shows for an address it does not have (404.html).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { Marked, Parser, type Token, type Tokens } from "marked";
import { PRODUCT_NAME, RELEASE_REPOSITORY } from "../packages/brand/src/index.ts";
import { escape, shareTags, unescape } from "./site-share.ts";

/** The repository: the docs are read from it by their paths in it. */
const REPO = fileURLToPath(new URL("../", import.meta.url));

const REPOSITORY = `https://github.com/${RELEASE_REPOSITORY}`;
const USER_DOCS = "docs/user";
const PICTURES = "pictures";
/** Markdown outside docs/user rendered among the docs: a promise to the person belongs on the site. */
const ALSO_RENDERED = ["docs/promises-and-limits.md"];

/**
 * A heading's anchor as GitHub makes it, so a link to `page.md#section` lands on the same heading
 * here and there: lower case, only letters, digits, spaces, `-` and `_`, spaces as `-`. An anchor
 * the page already has gets the next free `-1`, `-2` after it, counting every anchor given out.
 */
export function anchorOf(text: string, taken: Map<string, number>): string {
  const base = text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replaceAll(" ", "-");
  let anchor = base;
  while (taken.has(anchor)) {
    const count = (taken.get(base) ?? 0) + 1;
    taken.set(base, count);
    anchor = `${base}-${String(count)}`;
  }
  taken.set(anchor, 0);
  return anchor;
}

/** Each file the docs' pages may lead to, by its path in the repository, with its path in site/docs/. */
type Places = ReadonlyMap<string, string>;

/**
 * A link's address on the site, from the address the Markdown file `from` gives: a page or a
 * picture of the docs becomes its file in site/docs/, the anchor kept; an anchor, or a link out
 * over `http`, `https` or `mailto`, stays as it is. A picture is one of the docs' own. Anything
 * else stops the build, naming the file and the address: a dead link or a picture from another
 * host never reaches a page.
 */
function siteHref(
  href: string,
  from: string,
  places: Places,
  kind: "link" | "picture" = "link",
): string {
  if (kind === "link" && (href === "" || href.startsWith("#") || /^(https?|mailto):/i.test(href))) {
    return href;
  }
  if (/^[a-z][a-z0-9+.-]*:|^[/\\]/i.test(href)) {
    throw new Error(`${from}: the ${kind} ${href} is not one the site may show`);
  }
  const cut = href.search(/[?#]/);
  const path = cut === -1 ? href : href.slice(0, cut);
  const rest = cut === -1 ? "" : href.slice(cut);
  const target = posix.normalize(posix.join(posix.dirname(from), path));
  const place = places.get(target);
  if (place === undefined) {
    throw new Error(
      `${from}: the ${kind} ${href} leads to ${target}, which the site does not have`,
    );
  }
  return place + rest;
}

/**
 * A link's address on a page of the docs, from what `siteHref` gives: a page of the docs by its
 * short address, relative, so a click is one request; anything else as it is.
 */
const linkTo = (href: string): string =>
  /^[a-z][a-z0-9+.-]*:/i.test(href)
    ? href
    : href.replace(/^index\.html(?=$|[?#])/, "./").replace(/\.html(?=$|[?#])/, "");

/** A PNG's width and height from its header, for the page to keep the picture's room. */
function pngSize(data: Buffer): { width: number; height: number } | undefined {
  const png = data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return png && data.length >= 24
    ? { width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
    : undefined;
}

interface Page {
  /** The page's file in site/docs/. */
  readonly file: string;
  readonly title: string;
  readonly description: string;
  readonly body: string;
}

interface Group {
  readonly title: string | undefined;
  readonly files: string[];
}

/** The plain text of inline tokens, as a reader sees it. */
function textOf(tokens: Token[]): string {
  const parser = new Parser();
  return unescape(parser.parseInline(tokens, parser.textRenderer));
}

/**
 * One Markdown file, `from` by its path in the repository, as the body of its page, with its title
 * and the words a search shows.
 */
function render(
  from: string,
  markdown: string,
  places: Places,
  pictures: ReadonlyMap<string, Buffer>,
): Page {
  const file = places.get(from) ?? from;
  const marked = new Marked({ gfm: true });
  const taken = new Map<string, number>();
  let title: string | undefined;
  marked.use({
    renderer: {
      heading({ tokens, depth }) {
        const text = unescape(this.parser.parseInline(tokens, this.parser.textRenderer));
        if (depth === 1) title ??= text;
        const id = anchorOf(text, taken);
        return `<h${String(depth)} id="${escape(id)}">${this.parser.parseInline(tokens)}</h${String(depth)}>\n`;
      },
      // A command in a sentence may wrap on a narrow screen, but only at its spaces: a browser
      // would also break it after a hyphen, and `--section` would read as two words.
      codespan({ text }) {
        const html = escape(text);
        const words = html.split(" ");
        return `<code>${words.length > 1 ? words.map((w) => `<span>${w}</span>`).join(" ") : html}</code>`;
      },
      // The docs are plain Markdown: HTML in them shows as the text it is.
      html({ text }) {
        return escape(text);
      },
      image({ href, title: tip, text }) {
        const data = pictures.get(href);
        const size = data === undefined ? undefined : pngSize(data);
        const img =
          `<img src="${escape(href)}" alt="${escape(text)}"` +
          (tip ? ` title="${escape(tip)}"` : "") +
          (size ? ` width="${String(size.width)}" height="${String(size.height)}"` : "") +
          ` loading="lazy" />`;
        // A picture of the product in Washi takes its Sumi twin where the reader's system is dark.
        const dark = href.replace(/-washi\.png$/, "-sumi.png");
        return dark !== href && pictures.has(dark)
          ? `<picture><source media="(prefers-color-scheme: dark)" srcset="${escape(dark)}" />${img}</picture>`
          : img;
      },
    },
  });
  const tokens = marked.lexer(markdown);
  void marked.walkTokens(tokens, (token) => {
    if (token.type === "link" || token.type === "image") {
      const link = token as Tokens.Link | Tokens.Image;
      link.href =
        token.type === "image"
          ? siteHref(link.href, from, places, "picture")
          : linkTo(siteHref(link.href, from, places));
    }
  });
  const first = tokens.find((t): t is Tokens.Paragraph => t.type === "paragraph");
  const body = marked.parser(tokens);
  const description = first === undefined ? "" : textOf(first.tokens).replace(/\s+/g, " ");
  return { file, title: title ?? file.replace(/\.html$/, ""), description, body };
}

/**
 * The contents, from the index's links to other pages in the order it gives them, grouped under
 * the index's `## ` headings. A page linked twice keeps its first place.
 */
function contents(index: string, places: Places, pages: ReadonlySet<string>): Group[] {
  const marked = new Marked({ gfm: true });
  const groups: Group[] = [{ title: undefined, files: [] }];
  const listed = new Set<string>();
  void marked.walkTokens(marked.lexer(index), (token) => {
    if (token.type === "heading" && (token as Tokens.Heading).depth >= 2) {
      groups.push({ title: textOf((token as Tokens.Heading).tokens), files: [] });
    } else if (token.type === "link") {
      const href = (token as Tokens.Link).href;
      const file = siteHref(href, `${USER_DOCS}/README.md`, places).replace(/#.*$/, "");
      if (file === "index.html" || !pages.has(file) || listed.has(file)) return;
      listed.add(file);
      groups.at(-1)?.files.push(file);
    }
  });
  return groups.filter((group) => group.files.length > 0);
}

interface Frame {
  /** The way from the page to the site's root, which is also the start page's address: `../` from a page of the docs, `./` from one at the root, `/` for 404.html. */
  readonly root: string;
  /** The page's file in site/, for its one address and its card; 404.html, which has neither, has none. */
  readonly file?: string;
  readonly title: string;
  readonly description: string;
  /** The place of the site's own navigation the page belongs to. */
  readonly current?: "install" | "docs";
  readonly body: string;
  readonly bodyClass?: string;
}

/** A page of the site around its body: the site's head, its navigation and its footer. */
function frame({ root, file, title, description, current, body, bodyClass }: Frame): string {
  const here = (place: Frame["current"]) => (place === current ? ' aria-current="page"' : "");
  return `<!doctype html>
<html lang="en" data-theme="system">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escape(title)}</title>${description === "" ? "" : `\n    <meta name="description" content="${escape(description)}" />`}
    <link rel="icon" href="${root}brand/favicon.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="${root}brand/icon-192.png" />
    <link rel="stylesheet" href="${root}theme.css" />
    <link rel="stylesheet" href="${root}site.css" />${
      file === undefined
        ? ""
        : shareTags({ file, title, description })
            .map((tag) => `\n    ${tag}`)
            .join("")
    }
  </head>
  <body${bodyClass === undefined ? "" : ` class="${bodyClass}"`}>
    <a class="skip" href="#page">Skip to the page</a>
    <header class="bar">
      <a class="home" href="${root}">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="${root}brand/wordmark-paper.svg" />
          <img src="${root}brand/wordmark-ink.svg" alt="${PRODUCT_NAME}" width="177" height="48" />
        </picture>
      </a>
      <nav aria-label="Site">
        <a href="${root}install"${here("install")}>Install</a>
        <a href="${root}docs/"${here("docs")}>Docs</a>
        <a href="${REPOSITORY}">Source</a>
      </nav>
    </header>
${body}
    <footer class="wide">
      <p>
        ${PRODUCT_NAME} is source-available under the Sustainable Use License 1.0: use it and change it for
        your own work, but do not sell it or offer it as a paid service.
        <span class="links"><a href="${root}licence">The licence</a> ·
        <a href="${REPOSITORY}">The source</a> ·
        <a href="${REPOSITORY}/issues">Report a problem</a></span>
      </p>
    </footer>
  </body>
</html>
`;
}

/** A page of the docs in its frame: the contents, the page, the previous and the next. */
function docsPage(
  page: Page,
  index: string,
  groups: readonly Group[],
  titles: Map<string, string>,
) {
  const order = ["index.html", ...groups.flatMap((group) => group.files)];
  const at = order.indexOf(page.file);
  const near = (file: string | undefined, rel: "prev" | "next") =>
    file === undefined || at === -1
      ? ""
      : `\n          <a rel="${rel}" href="${linkTo(file)}"><span>${rel === "prev" ? "Previous" : "Next"}</span> ${escape(titles.get(file) ?? file)}</a>`;
  const item = (file: string) =>
    `<li><a href="${linkTo(file)}"${file === page.file ? ' aria-current="page"' : ""}>${escape(titles.get(file) ?? file)}</a></li>`;
  const lists = groups
    .map((group) =>
      [
        group.title === undefined ? "" : `<p class="group">${escape(group.title)}</p>`,
        `<ul>${group.files.map(item).join("")}</ul>`,
      ].join(""),
    )
    .join("\n          ");
  const pager = `${near(order[at - 1], "prev")}${near(order[at + 1], "next")}`;
  const body = `    <div class="docs">
      <details class="contents">
        <summary>Contents</summary>
        <nav aria-label="Docs">
          <a class="top" href="./"${page.file === "index.html" ? ' aria-current="page"' : ""}>${escape(index)}</a>
          ${lists}
        </nav>
      </details>
      <main id="page">
        <article class="prose">
${page.body.trimEnd()}
        </article>${pager === "" ? "" : `\n        <nav class="pager" aria-label="Previous and next">${pager}\n        </nav>`}
      </main>
    </div>`;
  return frame({
    root: "../",
    file: `docs/${page.file}`,
    title: page.file === "index.html" ? page.title : `${page.title} · ${PRODUCT_NAME} docs`,
    description: page.description,
    current: "docs",
    body,
  });
}

/**
 * The licence as a page, from the repository's LICENSE: its own text, its headings, paragraphs and
 * lists as the Markdown gives them.
 */
export function licencePage(): string {
  const page = render("LICENSE", readFileSync(join(REPO, "LICENSE"), "utf8"), new Map(), new Map());
  return frame({
    root: "./",
    file: "licence.html",
    title: `Licence · ${PRODUCT_NAME}`,
    description: `The licence of ${PRODUCT_NAME}, as its source holds it.`,
    body: `    <main id="page" class="column">
      <article class="prose">
${page.body.trimEnd()}
      </article>
    </main>`,
  });
}

/** What every host shows for an address the site does not have: from any depth, so from the root. */
const NOT_FOUND = frame({
  root: "/",
  title: `Not here · ${PRODUCT_NAME}`,
  description: "",
  body: `    <main id="page" class="column prose">
      <h1>Not here</h1>
      <p>
        There is no page at this address. It may have moved:
        <a href="/">the start page</a>, <a href="/install">Install</a> and
        <a href="/docs/">the docs</a> lead to everything on this site.
      </p>
    </main>`,
});

/**
 * A folder's files, by name in code-point order, or none when there is no such folder. The order
 * is fixed so a build with several faults names the same one first on every system: a directory's
 * own listing is alphabetical on Windows and in no set order on Linux.
 */
const filesIn = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .sort()
    : [];

/**
 * The site's generated files from the docs in the repository at `root`, by their paths in site/: a
 * page for each Markdown file of docs/user and for the promises, the pictures beside them, the
 * docs' index (also when there are no docs yet) and 404.html.
 */
export function docsPages(root: string = REPO): Map<string, Buffer | string> {
  const markdown = [
    ...filesIn(join(root, USER_DOCS))
      .filter((name) => name.endsWith(".md"))
      .map((name) => `${USER_DOCS}/${name}`),
    ...ALSO_RENDERED.filter((path) => existsSync(join(root, path))),
  ];
  const pictures = new Map(
    filesIn(join(root, USER_DOCS, PICTURES)).map((name) => [
      `${PICTURES}/${name}`,
      readFileSync(join(root, USER_DOCS, PICTURES, name)),
    ]),
  );
  const places: Places = new Map([
    ...markdown.map((path): [string, string] => {
      const name = posix.basename(path, ".md");
      return [path, name === "README" ? "index.html" : `${name}.html`];
    }),
    ...[...pictures.keys()].map((path): [string, string] => [`${USER_DOCS}/${path}`, path]),
  ]);
  const pages = markdown.map((path) =>
    render(path, readFileSync(join(root, path), "utf8"), places, pictures),
  );
  const out = new Map<string, Buffer | string>([["404.html", NOT_FOUND]]);
  const index = pages.find((page) => page.file === "index.html");
  if (index === undefined) throw new Error(`${USER_DOCS}/README.md, the docs' index, is missing`);
  const groups = contents(
    readFileSync(join(root, USER_DOCS, "README.md"), "utf8"),
    places,
    new Set(pages.map((page) => page.file)),
  );
  const titles = new Map(pages.map((page) => [page.file, page.title]));
  for (const page of pages) {
    out.set(`docs/${page.file}`, docsPage(page, index.title, groups, titles));
  }
  for (const [path, data] of pictures) out.set(`docs/${path}`, data);
  return out;
}

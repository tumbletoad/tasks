// The site (site/) is static files, served as hosting/ sets the host up: whole as the host answers
// (site-host.ts), loading nothing from another host, running no script, and showing the product's
// current name, icon, font and colours, the install lines a release serves, and the user docs
// (docs/user/) as pages.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { RELEASE_REPOSITORY, WEBSITE } from "../packages/brand/src/index.ts";
import {
  TUTORIAL_CHAPTERS,
  TUTORIAL_FOR_AGENTS,
  TUTORIAL_LAST,
  TUTORIAL_PAGE,
} from "../packages/service/src/hub/tutorial-steps.ts";
import { bootstrapFile } from "../packages/service/src/version/release.ts";
import { NOT_NOTARISED_ON_MAC, UNSIGNED_ON_WINDOWS, WINDOWS_VERIFIER } from "./release/github.ts";
import { anchorOf, docsPages } from "./site-docs.ts";
import { repositoryFiles } from "./machine-facts.ts";
import { repoRoot } from "./run.ts";
import { checkSite } from "./site-check.ts";
import { answer, isServed, serveSite, shortPath, SITE } from "./site-host.ts";
import { cardFiles, docsFolderFiles, siteCopies } from "./site.ts";
import { addressOf, CARD, SITE_URL, unescape } from "./site-share.ts";

const REPOSITORY = `https://github.com/${RELEASE_REPOSITORY}`;

type Site = ReadonlyMap<string, Buffer | string>;

let read: Map<string, Buffer> | undefined;

/** Every file in site/, by its path there, read once. */
function committed(): Map<string, Buffer> {
  return (read ??= new Map(
    readdirSync(SITE, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const at = join(entry.parentPath, entry.name);
        return [relative(SITE, at).replaceAll("\\", "/"), readFileSync(at)];
      }),
  ));
}

const text = (site: Site, path: string): string => String(site.get(path) ?? "");

/**
 * The addresses a file names: what the browser loads with it, where its links lead, and the
 * addresses it gives for others to read (a page's one address and its card, the sitemap's), which
 * nothing loads.
 */
function addresses(
  site: Site,
  path: string,
): { loads: string[]; links: string[]; names: string[] } {
  const body = text(site, path);
  const found = { loads: [] as string[], links: [] as string[], names: [] as string[] };
  if (path.endsWith(".css")) {
    found.loads = [...body.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => m[1] ?? "");
  } else if (path.endsWith(".xml")) {
    found.names = [...body.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1] ?? "");
  } else if (path.endsWith(".txt")) {
    found.names = [...body.matchAll(/^Sitemap: (.*)$/gm)].map((m) => m[1] ?? "");
  }
  for (const [tag, name = ""] of path.endsWith(".html")
    ? body.matchAll(/<([a-z]+)\b[^>]*>/gi)
    : []) {
    const element = name.toLowerCase();
    for (const [, attribute = "", value = ""] of tag.matchAll(
      /\s(href|src|srcset|content)="([^"]*)"/g,
    )) {
      if (attribute === "content") {
        if (element === "meta" && /^[a-z]+:\/\//i.test(value)) found.names.push(value);
        continue;
      }
      const values =
        attribute === "srcset"
          ? value.split(",").map((part) => part.trim().split(/\s+/)[0] ?? "")
          : [value];
      const kind = element === "a" ? "links" : /\srel="canonical"/.test(tag) ? "names" : "loads";
      found[kind].push(...values);
    }
  }
  return found;
}

/**
 * What in the site's pages and stylesheets leads nowhere, as the host answers (site-host.ts): a file
 * loaded from another host or by an address the host does not answer with it, a link to an address
 * the host does not answer with a page (a redirect is a second request) or to a heading its page
 * lacks, a link out that is not HTTPS, and a named address of the site that is not a page's or a
 * file's own. Only the files `checked` admits are read.
 */
function broken(site: Site, checked: (path: string) => boolean = () => true): string[] {
  const files = new Set([...site.keys()].filter(isServed));
  /** The file an address of the site is answered with, or undefined when it is none or elsewhere. */
  const fileAt = (address: URL): string | undefined => {
    const found = address.origin === SITE_URL ? answer(files, address.pathname) : undefined;
    return found?.status === 200 ? found.file : undefined;
  };
  const found: string[] = [];
  for (const path of site.keys()) {
    if (!/\.(html|css|xml|txt)$/.test(path) || !checked(path)) continue;
    const at = `${SITE_URL}${path.endsWith(".html") ? shortPath(path) : `/${path}`}`;
    const { loads, links, names } = addresses(site, path);
    for (const address of names) {
      if (fileAt(new URL(address)) === undefined) found.push(`${path} names ${address}`);
    }
    for (const address of loads) {
      const relative = !/^[a-z][a-z0-9+.-]*:|^\/\//i.test(address);
      if (!relative || fileAt(new URL(address, at)) === undefined) {
        found.push(`${path} loads ${address}`);
      }
    }
    for (const address of links) {
      const url = new URL(address, at);
      if (url.origin !== SITE_URL) {
        if (url.protocol !== "https:") found.push(`${path} leads to ${address}`);
        continue;
      }
      const file = fileAt(url);
      const anchor = url.hash.slice(1);
      if (file === undefined || (anchor !== "" && !text(site, file).includes(`id="${anchor}"`))) {
        found.push(`${path} leads to ${address}`);
      }
    }
  }
  return found;
}

const pages = (site: Site) => [...site.keys()].filter((path) => path.endsWith(".html"));

describe("[A7.site.whole] the site is whole as static files", () => {
  test("every file a page or a stylesheet loads is in site/, and every link leads to a page or out over HTTPS", () => {
    expect(broken(committed())).toEqual([]);
  });

  test("an address of the site that leads to no page or file, or only by a redirect, is found, and a page loads nothing by such an address", () => {
    const site = new Map<string, Buffer | string>(committed());
    site.set(
      "docs/tasks.html",
      `${text(site, "docs/tasks.html")}
<link rel="canonical" href="${SITE_URL}/docs/nowhere" />
<meta property="og:image" content="${SITE_URL}/brand/no-card.png" />
<meta property="og:url" content="http://${SITE_URL.slice("https://".length)}/docs/tasks" />
<a href="${SITE_URL}/docs/gone">gone</a>
<a href="${SITE_URL}/docs/tasks">here</a>
<a href="agents.html">one request more</a>
<a href="../docs">one request more</a>
<img src="${SITE_URL}/brand/favicon.svg" />`,
    );
    site.set("sitemap.xml", `${text(site, "sitemap.xml")}<loc>${SITE_URL}/missing</loc>`);
    expect(broken(site).sort()).toEqual(
      [
        `docs/tasks.html loads ${SITE_URL}/brand/favicon.svg`,
        `docs/tasks.html leads to ${SITE_URL}/docs/gone`,
        "docs/tasks.html leads to agents.html",
        "docs/tasks.html leads to ../docs",
        `docs/tasks.html names ${SITE_URL}/docs/nowhere`,
        `docs/tasks.html names ${SITE_URL}/brand/no-card.png`,
        `docs/tasks.html names http://${SITE_URL.slice("https://".length)}/docs/tasks`,
        `sitemap.xml names ${SITE_URL}/missing`,
      ].sort(),
    );
  });

  test("it runs no script", () => {
    const site = committed();
    const running = pages(site).filter((path) =>
      /<script|<iframe|<object|<embed|<form|\son[a-z]+=|javascript:/i.test(text(site, path)),
    );
    expect(running).toEqual([]);
  });
});

describe("[A7.site.brand] the site's name, icon, font, colours and docs are the product's current ones", () => {
  test("each copy in site/ is what `pnpm site` writes now", async () => {
    const site = committed();
    const stale = [...(await siteCopies())]
      .filter(([path, data]) => !site.get(path)?.equals(Buffer.from(data)))
      .map(([path]) => path);
    expect(stale, "run pnpm site and commit what it wrote").toEqual([]);
  });

  test("site/docs/ holds only what `pnpm site` writes", async () => {
    const copies = await siteCopies();
    expect(
      docsFolderFiles().filter((path) => !copies.has(path)),
      "run pnpm site",
    ).toEqual([]);
  });

  test("every link to the repository in the site, the README and the docs names the brand's", () => {
    const owner = RELEASE_REPOSITORY.slice(0, RELEASE_REPOSITORY.indexOf("/"));
    const link = new RegExp(`github\\.com/${owner}/([\\w.-]+)`, "g");
    const elsewhere = repositoryFiles(repoRoot)
      .filter((file) => /^(README\.md$|docs\/.*\.md$|site\/.*\.html$)/.test(file))
      .flatMap((file) =>
        [...readFileSync(join(repoRoot, file), "utf8").matchAll(link)]
          .filter((m) => `${owner}/${m[1] ?? ""}` !== RELEASE_REPOSITORY)
          .map((m) => `${file}: ${m[0]}`),
      );
    expect(elsewhere, `change each to ${RELEASE_REPOSITORY}, then run pnpm site`).toEqual([]);
  });
});

describe("[A7.site.install] Install gives the lines a release serves, as the docs do", () => {
  const line = {
    sh: `curl -fsSL ${REPOSITORY}/releases/latest/download/${bootstrapFile("sh")} | sh`,
    ps1: `irm ${REPOSITORY}/releases/latest/download/${bootstrapFile("ps1")} | iex`,
  };

  test("the line for Linux and macOS and the line for Windows, each on a line of its own", () => {
    const page = text(committed(), "install.html");
    const lines = [...page.matchAll(/<pre\b[^>]*>\s*<code>([^<]*)<\/code>/g)];
    expect(lines.map((m) => m[1])).toEqual([line.sh, line.ps1]);
    const docs = readFileSync(new URL("../docs/user/install.md", import.meta.url), "utf8");
    expect(docs).toContain(line.sh);
    expect(docs).toContain(line.ps1);
  });

  test("what checks the release on Windows, and what Windows and macOS do with an app that is not signed, in the release's words", () => {
    const words = (html: string) =>
      html
        .replace(/<[^>]+>/g, "")
        .replaceAll("&amp;", "&")
        .replace(/\s+/g, " ");
    expect(words(text(committed(), "install.html"))).toContain(UNSIGNED_ON_WINDOWS);
    expect(words(text(committed(), "install.html"))).toContain(WINDOWS_VERIFIER);
    expect(words(text(committed(), "install.html"))).toContain(NOT_NOTARISED_ON_MAC);
  });
});

const made: string[] = [];
afterAll(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A repository holding `files` in docs/user/, by their paths there, and `promises` beside them. */
function repository(files: Record<string, string | Buffer>, promises?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "site-docs-"));
  made.push(dir);
  const all = {
    ...files,
    ...(promises === undefined ? {} : { "../promises-and-limits.md": promises }),
  };
  for (const [path, data] of Object.entries(all)) {
    const at = join(dir, "docs/user", path);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, data);
  }
  return dir;
}

/** A PNG file's first bytes, enough for its size: a signature and the header's width and height. */
function png(width: number, height: number): Buffer {
  const data = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(data);
  data.writeUInt32BE(13, 8);
  data.write("IHDR", 12);
  data.writeUInt32BE(width, 16);
  data.writeUInt32BE(height, 20);
  return data;
}

const README = `# The docs

How it works, in order.

## Start

- [Install it](./install.md)
- [A first space](./first-space.md): where to begin.

## With agents

- [Agents & their tools](./agents.md#setting-up)
- [Install it again](./install.md)
- [What it promises](../promises-and-limits.md)
`;

const PROMISES = "# What it promises\n\n## Installing\n\nIt installs for you alone.\n";

const DOCS = {
  "README.md": README,
  "install.md": `# Install it

One line installs it; [agents](./agents.md#open-a-task) come after, and [the promises](../promises-and-limits.md#installing) say what holds.

## On Linux

\`\`\`sh
curl -fsSL https://example.org/install.sh | sh
  indented
\`\`\`

![Today in the sample](./pictures/today-washi.png)

## On Linux
`,
  "first-space.md": "# A first space\n\nA space is one tree. Back to [the start](./README.md).\n",
  "agents.md": "# Agents & their tools\n\n## Setting up\n\nText.\n\n## Open a task\n\nMore.\n",
  "pictures/today-washi.png": png(1440, 900),
  "pictures/today-sumi.png": png(1440, 900),
};

/** What `pnpm site` writes from a repository's docs: the files whose links a sample repository can hold. */
const fromDocs = (path: string): boolean => /^(docs\/|sitemap\.xml$|robots\.txt$)/.test(path);

/** The site as `pnpm site` would write it in the repository `root`: its files, with its docs' pages. */
async function siteWith(root: string): Promise<Map<string, Buffer | string>> {
  const site = new Map<string, Buffer | string>(committed());
  for (const path of site.keys()) if (path.startsWith("docs/")) site.delete(path);
  for (const [path, data] of await siteCopies(root)) site.set(path, data);
  return site;
}

describe("[A7.site.docs] the user docs are pages of the site, in the order the index gives", () => {
  let site: Site = new Map();
  beforeAll(async () => {
    site = await siteWith(repository(DOCS, PROMISES));
  });
  const page = (path: string) => text(site, path);

  test("each Markdown file is a page, and the promises one: README.md the index, the first heading its title", () => {
    expect(
      pages(site)
        .filter((path) => path.startsWith("docs/"))
        .sort(),
    ).toEqual([
      "docs/agents.html",
      "docs/first-space.html",
      "docs/index.html",
      "docs/install.html",
      "docs/promises-and-limits.html",
    ]);
    expect(page("docs/install.html")).toContain("<title>Install it · TTasks docs</title>");
    expect(page("docs/install.html")).toContain('<h1 id="install-it">Install it</h1>');
    expect(page("docs/index.html")).toContain("<title>The docs</title>");
    expect(page("docs/install.html")).toMatch(
      /<meta name="description" content="One line installs it; agents come after/,
    );
  });

  test("links between pages lead to their short addresses and headings, and pictures within the site, the promises' too", () => {
    expect(broken(site, fromDocs)).toEqual([]);
    expect(page("docs/install.html")).toContain('href="agents#open-a-task"');
    expect(page("docs/first-space.html")).toContain('href="./"');
    expect(page("docs/install.html")).toContain('href="promises-and-limits#installing"');
  });

  test("a relative link to a file the site does not render stops the build, naming the file and the link", () => {
    const dead = repository(
      {
        ...DOCS,
        "agents.md": "# Agents\n\nSee [the plan](../PLAN.md).\n",
        "../PLAN.md": "# The plan\n",
      },
      PROMISES,
    );
    expect(() => docsPages(dead)).toThrow(
      "docs/user/agents.md: the link ../PLAN.md leads to docs/PLAN.md, which the site does not have",
    );
  });

  test("the docs are plain Markdown: HTML in them shows as text, and only links out over http, https or mailto and their own pictures reach a page", async () => {
    const agentsPage = (markdown: string) =>
      repository({ ...DOCS, "agents.md": `# Agents\n\n${markdown}\n` }, PROMISES);
    const markup = await siteWith(
      agentsPage(
        'Some <em>marked</em> words, and `ttasks <b>show</b> <task>`.\n\n<div class="note">A block.</div>\n\n[Mail](mailto:someone@example.org) and [the web](https://example.org).',
      ),
    );
    const agents = text(markup, "docs/agents.html");
    expect(agents).toContain("Some &lt;em&gt;marked&lt;/em&gt; words,");
    expect(agents).toContain("&lt;div class=&quot;note&quot;&gt;A block.&lt;/div&gt;");
    expect(agents).not.toContain("<em>");
    expect(agents).toContain("&lt;b&gt;show&lt;/b&gt;</span> <span>&lt;task&gt;");
    expect(agents).not.toContain("<b>");
    expect(agents).toContain('href="mailto:someone@example.org"');
    expect(agents).toContain('href="https://example.org"');
    for (const [kind, markdown] of [
      ["link", "[run](javascript:void%200)"],
      ["link", "[file](file:///etc/hosts)"],
      ["picture", "![far](https://example.org/a.png)"],
      ["picture", "![root](/a.png)"],
    ] as const) {
      expect(() => docsPages(agentsPage(markdown))).toThrow(`docs/user/agents.md: the ${kind} `);
    }
  });

  test("the contents list the pages in the index's order and groups, the page itself marked", () => {
    const contents =
      /<nav aria-label="Docs">([\s\S]*?)<\/nav>/.exec(page("docs/first-space.html"))?.[1] ?? "";
    const entries = [
      ...contents.matchAll(/<(p) class="group">([^<]+)<|<a [^>]*href="([^"]+)"([^>]*)>([^<]+)</g),
    ].map((m) =>
      m[1] === "p"
        ? `[${m[2] ?? ""}]`
        : `${m[5] ?? ""}${(m[4] ?? "").includes("aria-current") ? " (here)" : ""}`,
    );
    expect(entries).toEqual([
      "The docs",
      "[Start]",
      "Install it",
      "A first space (here)",
      "[With agents]",
      "Agents &amp; their tools",
      "What it promises",
    ]);
  });

  test("each page leads to the previous and the next in that order", () => {
    const pager = (path: string) =>
      [...page(path).matchAll(/<a rel="(prev|next)" href="([^"]+)">/g)].map(
        (m) => `${m[1] ?? ""} ${m[2] ?? ""}`,
      );
    expect(pager("docs/index.html")).toEqual(["next install"]);
    expect(pager("docs/first-space.html")).toEqual(["prev install", "next agents"]);
    expect(pager("docs/agents.html")).toEqual(["prev first-space", "next promises-and-limits"]);
  });

  test("headings take GitHub's anchors, so a link from GitHub lands on the same heading", () => {
    const taken = new Map<string, number>();
    expect(
      ["On Linux", "On Linux", "On Linux-1", "What's `ttasks` for?", "Ünïcode & more"].map((t) =>
        anchorOf(t, taken),
      ),
    ).toEqual(["on-linux", "on-linux-1", "on-linux-1-1", "whats-ttasks-for", "ünïcode--more"]);
    expect(page("docs/install.html")).toContain('<h2 id="on-linux-1">');
  });

  test("code keeps its lines, and a picture keeps its room and takes its Sumi twin on a dark system", () => {
    expect(page("docs/install.html")).toContain("| sh\n  indented\n</code></pre>");
    const article = page("docs/install.html").split("<article")[1] ?? "";
    const picture = /<picture>([\s\S]*?)<\/picture>/.exec(article)?.[1] ?? "";
    const attribute = (tag: string, name: string) =>
      new RegExp(`<${tag}\\b[^>]*\\s${name}="([^"]*)"`).exec(picture)?.[1];
    expect(attribute("source", "media")).toBe("(prefers-color-scheme: dark)");
    expect(attribute("source", "srcset")).toBe("pictures/today-sumi.png");
    expect(attribute("img", "src")).toBe("pictures/today-washi.png");
    expect(attribute("img", "alt")).toBe("Today in the sample");
    expect([attribute("img", "width"), attribute("img", "height")]).toEqual(["1440", "900"]);
  });
});

/** A page's tags that give its one address and its card, each by its rel, property or name. */
function shareTagsOf(html: string): Map<string, string> {
  const tags = new Map<string, string>();
  for (const [tag] of html.matchAll(/<(?:link|meta)\b[^>]*>/g)) {
    const attribute = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
    if (attribute("rel") === "canonical") tags.set("canonical", attribute("href") ?? "");
    const key = attribute("property") ?? attribute("name") ?? "";
    if (/^(og|twitter):/.test(key)) tags.set(key, attribute("content") ?? "");
  }
  return tags;
}

describe("[A7.site.share] each page has one address and a card for a shared link, and the sitemap lists them all", () => {
  const written = () => siteWith(repository(DOCS, PROMISES));
  const PAGES = [
    "index.html",
    "install.html",
    "licence.html",
    "docs/index.html",
    "docs/agents.html",
    "docs/first-space.html",
    "docs/install.html",
    "docs/promises-and-limits.html",
  ];

  test("the sitemap lists each page by its one address, the docs' own pages too, and robots.txt names it", async () => {
    const site = await written();
    const listed = [...text(site, "sitemap.xml").matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
    expect(listed.sort()).toEqual(
      [
        `${SITE_URL}/`,
        `${SITE_URL}/install`,
        `${SITE_URL}/licence`,
        `${SITE_URL}/docs/`,
        `${SITE_URL}/docs/agents`,
        `${SITE_URL}/docs/first-space`,
        `${SITE_URL}/docs/install`,
        `${SITE_URL}/docs/promises-and-limits`,
      ].sort(),
    );
    expect(text(site, "robots.txt")).toBe(
      `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}/sitemap.xml\n`,
    );
    expect(broken(site, fromDocs)).toEqual([]);
  });

  test("each page names its one address and the card, with its own title and description; the page for a missing address names none", async () => {
    const site = await written();
    for (const file of PAGES) {
      const html = text(site, file);
      const description = /<meta\s+name="description"\s+content="([^"]*)"/.exec(html)?.[1];
      expect(Object.fromEntries(shareTagsOf(html)), file).toEqual({
        canonical: addressOf(file),
        "og:type": "website",
        "og:site_name": "TTasks",
        "og:url": addressOf(file),
        "og:title": /<title>([^<]*)<\/title>/.exec(html)?.[1],
        "og:description": description,
        "og:image": `${SITE_URL}/${CARD.file}`,
        "og:image:width": "1200",
        "og:image:height": "630",
        "og:image:alt": CARD.alt,
        "twitter:card": "summary_large_image",
      });
    }
    expect(shareTagsOf(text(site, "404.html")).size).toBe(0);
  });
});

describe("[A7.site.licence] the licence is a page of the site, and every page's footer leads to it", () => {
  /** The text a reader reads in a piece of HTML or Markdown: its words, without markup or spacing. */
  const words = (text: string) => text.replace(/\s+/g, " ").trim();

  test("the page holds the repository's LICENSE word for word", () => {
    const html = text(committed(), "licence.html");
    const article = /<article class="prose">([\s\S]*)<\/article>/.exec(html)?.[1] ?? "";
    const license = readFileSync(join(repoRoot, "LICENSE"), "utf8")
      .replace(/^#+ |^- /gm, "")
      .replaceAll("`", "");
    expect(words(unescape(article.replace(/<[^>]*>/g, "")))).toBe(words(license));
  });

  test("the footer of every page leads to it", () => {
    const site = committed();
    const leads = pages(site).map((path) => {
      const at = `${SITE_URL}${shortPath(path)}`;
      const href = /<footer[\s\S]*<a href="([^"]*)">The licence<\/a>/.exec(text(site, path))?.[1];
      return [path, href === undefined ? undefined : new URL(href, at).href];
    });
    expect(Object.fromEntries(leads)).toEqual(
      Object.fromEntries(pages(site).map((path) => [path, `${SITE_URL}/licence`])),
    );
  });
});

describe("[A7.site.card] the card for a shared link is one picture, 1,200 by 630", () => {
  test("the card the pages name is in site/, and no other", () => {
    expect(cardFiles(), "run pnpm site and commit what it wrote").toEqual([CARD.file]);
    const card = committed().get(CARD.file) ?? Buffer.alloc(0);
    expect(card.subarray(1, 4).toString()).toBe("PNG");
    expect([card.readUInt32BE(16), card.readUInt32BE(20)]).toEqual([1200, 630]);
  });
});

describe("[A7.site.host] the host answers a page at its short address, leads its other addresses there, and answers what the site lacks with the nearest 404 page", () => {
  test("as the host's own routing does with automatic trailing slashes and a 404 page", () => {
    const files = new Set([
      "index.html",
      "file.html",
      "folder/index.html",
      "style.css",
      "404.html",
    ]);
    const answers = Object.fromEntries(
      [
        "/",
        "/index.html",
        "/file",
        "/file.html",
        "/folder",
        "/folder/",
        "/folder/index.html",
        "/style.css",
        "/style",
        "/folder/no/such",
      ].map((path) => {
        const found = answer(files, path);
        return [
          path,
          `${String(found.status)} ${found.status === 307 ? found.location : found.file}`,
        ];
      }),
    );
    expect(answers).toEqual({
      "/": "200 index.html",
      "/index.html": "307 /",
      "/file": "200 file.html",
      "/file.html": "307 /file",
      "/folder": "307 /folder/",
      "/folder/": "200 folder/index.html",
      "/folder/index.html": "307 /folder/",
      "/style.css": "200 style.css",
      "/style": "404 404.html",
      "/folder/no/such": "404 404.html",
    });
  });

  test("hosting/wrangler.jsonc sets the host up so: site/, automatic trailing slashes, the 404 page", () => {
    const at = new URL("../hosting/wrangler.jsonc", import.meta.url);
    const { config } = ts.parseConfigFileTextToJson(at.pathname, readFileSync(at, "utf8")) as {
      config: { assets: Record<string, string> };
    };
    expect(config.assets).toEqual({
      directory: "../site",
      html_handling: "auto-trailing-slash",
      not_found_handling: "404-page",
    });
  });
});

describe("[A7.site.shipped] every link to the docs that a release shipped keeps landing on its heading", () => {
  const shipped = readFileSync(new URL("site-shipped.txt", import.meta.url), "utf8")
    .split("\n")
    .filter((line) => line !== "");

  test("every link the tutorial writes is in the list of shipped links", () => {
    const tutorial = JSON.stringify([
      TUTORIAL_CHAPTERS,
      TUTORIAL_LAST,
      TUTORIAL_PAGE,
      TUTORIAL_FOR_AGENTS,
    ]);
    const written = [
      ...tutorial.matchAll(
        new RegExp(`https://${WEBSITE.replaceAll(".", "\\.")}(/docs/[^\\s)"\\\\]*)`, "g"),
      ),
    ].map((m) => m[1] ?? "");
    expect(written.length).toBeGreaterThan(15);
    expect([...new Set(written)].filter((link) => !shipped.includes(link))).toEqual([]);
  });

  test("each shipped link leads to a page of the site that has its heading", () => {
    const site = committed();
    const files = new Set([...site.keys()].filter(isServed));
    const lost = shipped.filter((link) => {
      const url = new URL(link, SITE_URL);
      let found = answer(files, url.pathname);
      if (found.status === 307) found = answer(files, found.location);
      const heading = url.hash.slice(1);
      return (
        found.status !== 200 ||
        (heading !== "" && !text(site, found.file).includes(`id="${heading}"`))
      );
    });
    expect(lost, "a renamed heading keeps its old anchor").toEqual([]);
  });
});

test("[A7.site.rules] the site has no file at an address the domain's own rules answer", () => {
  const taken = [...committed().keys()].filter(
    (path) => /^install\.(sh|ps1)$/.test(path) || /^(updates|downloads|releases)\//.test(path),
  );
  expect(taken).toEqual([]);
});

describe("[A7.site.live] the check of the live site holds the host to what the tests imitate", () => {
  test("it finds nothing on the site as the tests serve it", async () => {
    const site = await serveSite(SITE);
    try {
      expect(await checkSite(site.origin)).toEqual([]);
    } finally {
      await site.close();
    }
  });

  test("it finds a host that serves each file at its own path and without the headers", async () => {
    const server = createServer((request, response) => {
      const path = new URL(request.url ?? "/", "http://site").pathname;
      const file = join(SITE, path.endsWith("/") ? `${path}index.html` : path);
      const [status, data] =
        existsSync(file) && statSync(file).isFile()
          ? [200, readFileSync(file)]
          : [404, readFileSync(join(SITE, "404.html"))];
      response.writeHead(status, { "content-type": "text/html" }).end(data);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const origin = `http://127.0.0.1:${String(typeof address === "object" && address !== null ? address.port : 0)}`;
    try {
      const problems = await checkSite(origin);
      expect(problems).toContain("/install answers 404, not 200");
      expect(problems).toContain("/install.html answers 200, not 307");
      expect(problems).toContain("/no/such/page has Referrer-Policy: none");
      expect(problems).toContain("/site.css has the type text/html");
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
